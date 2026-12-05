import {
  PROXY_ENDPOINT,
  type ProxyHeader,
  type ProxyRequest,
  type ProxyResponse,
  type TunnelRoute,
} from "./api";

/**
 * Scalar rewrites every absolute target to `${SCALAR_PROXY_URL}?scalar_url=<target>` and moves
 * browser-forbidden headers into `x-scalar-*` names. Nothing is served at this path: the fetch
 * adapter below unpacks it and relays the request through the Tester proxy.
 */
export const SCALAR_PROXY_URL = "/api/api-studio/relay";

/** Correlates a sent request with its pre-request script run; never forwarded upstream. */
export const RUN_HEADER = "x-tester-script-run";
/** The operation key (`get /pets/{id}`) a request was built from; never forwarded upstream. */
export const OPERATION_HEADER = "x-tester-operation";
export const OPERATION_LABEL_HEADER = "x-tester-operation-label";
/** Optional explicit tunnel target id to route through; never forwarded upstream. */
export const TUNNEL_TARGET_HEADER = "x-tester-tunnel-target-id";
export const TUNNEL_ID_HEADER = "x-tester-tunnel-id";

const INTERNAL_HEADERS = new Set([
  RUN_HEADER,
  OPERATION_HEADER,
  OPERATION_LABEL_HEADER,
  TUNNEL_TARGET_HEADER,
  TUNNEL_ID_HEADER,
]);

const FORWARDED_AS: Record<string, string> = {
  "x-scalar-cookie": "cookie",
  "x-scalar-user-agent": "user-agent",
  "x-scalar-referer": "referer",
  "x-scalar-date": "date",
  "x-scalar-dnt": "dnt",
};

const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Resolve the real target of a request Scalar built, unwrapping the proxy marker URL. */
export function resolveTarget(raw: string, origin: string): string {
  const url = new URL(raw, origin);
  if (url.origin === origin && url.pathname === SCALAR_PROXY_URL) {
    const target = url.searchParams.get("scalar_url");
    if (!target) throw new Error("The request has no target URL.");
    return new URL(target, origin).toString();
  }
  return url.toString();
}

export function outgoingHeaders(headers: Headers): ProxyHeader[] {
  const result: ProxyHeader[] = [];
  headers.forEach((value, rawName) => {
    const name = rawName.toLowerCase();
    if (INTERNAL_HEADERS.has(name)) return;
    result.push({ name: FORWARDED_AS[name] ?? name, value });
  });
  return result;
}

export interface RelayedResponse {
  response: Response;
  /** Every upstream header, including `set-cookie`, which `Response` hides. */
  headers: ProxyHeader[];
  durationMs: number;
  sizeBytes: number;
}

export function toResponse(data: ProxyResponse, method: string): RelayedResponse {
  if (data.status < 200 || data.status > 599) {
    throw new Error(`The target answered with HTTP ${data.status}, which browsers can't display.`);
  }
  const headers = new Headers();
  const cookies: string[] = [];
  for (const { name, value } of data.headers) {
    if (name.toLowerCase() === "set-cookie") {
      cookies.push(value);
      continue;
    }
    try {
      headers.append(name, value);
    } catch {
      // Header values the Fetch API refuses are still visible to scripts through `headers`.
    }
  }
  if (cookies.length > 0) headers.set("x-scalar-set-cookie", cookies.join(", "));
  const empty = NULL_BODY_STATUSES.has(data.status) || method.toUpperCase() === "HEAD";
  const response = new Response(empty ? null : base64ToBytes(data.bodyBase64), {
    status: data.status,
    statusText: data.statusText,
    headers,
  });
  Object.defineProperty(response, "url", { value: data.url });
  Object.defineProperty(response, "redirected", { value: data.redirected });
  return {
    response,
    headers: data.headers,
    durationMs: data.durationMs,
    sizeBytes: data.sizeBytes,
  };
}

async function proxyError(response: Response): Promise<Error> {
  try {
    const data = (await response.json()) as { error?: { message?: unknown } };
    if (typeof data.error?.message === "string") return new Error(data.error.message);
  } catch {
    // Fall through to the generic message.
  }
  return new Error(`The Tester proxy failed with HTTP ${response.status}.`);
}

/** The tunnel target routed for a URL's origin, matching the server's canonical origin. */
export function routeFor(target: string, routes: TunnelRoute[]): string | null {
  let origin: string;
  try {
    origin = new URL(target).origin;
  } catch {
    return null;
  }
  return routes.find((route) => route.origin === origin)?.targetId ?? null;
}

export interface ProxyContext {
  workspaceId: string | null;
  saveHistory: boolean;
  routes: TunnelRoute[];
}

export interface ProxyFetchOptions {
  tlsVerify: () => boolean;
  context?: () => ProxyContext;
  onRelayed?: (runId: string, relayed: RelayedResponse) => void;
  /** Every finished relay, failed or not, so history views can refresh. */
  onSettled?: () => void;
}

export function proxyRequestBody(
  request: Request,
  target: string,
  body: Uint8Array | null,
  tlsVerify: boolean,
  context: ProxyContext | undefined,
): ProxyRequest {
  const method = request.method.toUpperCase();
  const operation = request.headers.get(OPERATION_HEADER);
  const operationLabel = request.headers.get(OPERATION_LABEL_HEADER);
  const explicitTargetId = request.headers.get(TUNNEL_TARGET_HEADER);
  const explicitTunnelHeader = request.headers.get(TUNNEL_ID_HEADER);
  const record = Boolean(context?.workspaceId && context.saveHistory);

  let tunnelId: string | null = null;
  let tunnelTargetId: string | null = null;

  if (explicitTunnelHeader && explicitTunnelHeader !== "default") {
    tunnelId = explicitTunnelHeader.startsWith("tunnel:")
      ? explicitTunnelHeader.replace("tunnel:", "")
      : explicitTunnelHeader;
  } else if (explicitTargetId && explicitTargetId !== "default") {
    if (explicitTargetId.startsWith("tunnel:")) {
      tunnelId = explicitTargetId.replace("tunnel:", "");
    } else {
      tunnelTargetId = explicitTargetId;
    }
  } else if (context) {
    tunnelTargetId = routeFor(target, context.routes);
  }

  return {
    url: target,
    method,
    headers: outgoingHeaders(request.headers),
    bodyBase64: body && body.byteLength > 0 ? bytesToBase64(body) : null,
    followRedirects: request.redirect !== "manual",
    tlsVerify,
    tunnelTargetId,
    tunnelId,
    workspaceId: record ? context?.workspaceId : null,
    operationKey: record ? operation : null,
    operationLabel: record ? operationLabel : null,
  };
}

/** A `fetch` replacement that sends every request through the Tester egress proxy. */
export function createProxyFetch(options: ProxyFetchOptions): typeof fetch {
  const proxyFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request && !init ? input : new Request(input, init);
    const target = resolveTarget(request.url, window.location.origin);
    const method = request.method.toUpperCase();
    const runId = request.headers.get(RUN_HEADER);
    const body =
      method === "GET" || method === "HEAD" ? null : new Uint8Array(await request.arrayBuffer());

    try {
      const relay = await fetch(PROXY_ENDPOINT, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-tester-client": "web" },
        signal: request.signal,
        body: JSON.stringify(
          proxyRequestBody(request, target, body, options.tlsVerify(), options.context?.()),
        ),
      });
      if (!relay.ok) throw await proxyError(relay);
      const relayed = toResponse((await relay.json()) as ProxyResponse, method);
      if (runId) options.onRelayed?.(runId, relayed);
      return relayed.response;
    } finally {
      options.onSettled?.();
    }
  };
  return proxyFetch as typeof fetch;
}
