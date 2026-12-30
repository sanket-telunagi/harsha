import { getSyncClientId } from "./sync-client";

export interface ApiErrorDetails {
  statusText?: string;
  body?: string;
  contentType?: string;
  headers?: { name: string; value: string }[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
    readonly details?: ApiErrorDetails,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export class NetworkError extends Error {
  constructor(message = "Could not reach the server.") {
    super(message);
    this.name = "NetworkError";
  }
}

const jsonHeaders = {
  "content-type": "application/json",
  "x-tester-client": "web",
} as const;

function summarizeNonJsonError(
  status: number,
  statusText: string,
  contentType: string,
  body: string,
): string {
  const trimmed = body.trim();
  if (trimmed && (contentType.toLowerCase().includes("html") || trimmed.startsWith("<"))) {
    const titleMatch = trimmed.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const h1Match = trimmed.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const rawHeading = (titleMatch?.[1] || h1Match?.[1] || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (rawHeading) return rawHeading.slice(0, 200);
  }
  if (trimmed) {
    const firstLine = trimmed.split(/\r?\n/, 1)[0]?.trim() ?? "";
    if (firstLine && !firstLine.startsWith("<")) return firstLine.slice(0, 200);
  }
  return statusText ? `${status} ${statusText}` : `HTTP ${status} Request failed.`;
}

async function parseResponsePayload(response: Response): Promise<{
  data: unknown;
  rawText: string;
  contentType: string;
  headers: { name: string; value: string }[];
}> {
  const rawText = await response.text();
  const contentType = response.headers.get("content-type") ?? "";
  const headers: { name: string; value: string }[] = [];
  response.headers.forEach((value, name) => {
    headers.push({ name, value });
  });

  const trimmed = rawText.trimStart();
  if (!trimmed) {
    return { data: {}, rawText, contentType, headers };
  }

  const ct = contentType.toLowerCase();
  const looksJson = ct.includes("json") || trimmed.startsWith("{") || trimmed.startsWith("[");
  if (looksJson && !trimmed.startsWith("<")) {
    try {
      return { data: JSON.parse(rawText) as unknown, rawText, contentType, headers };
    } catch {
      return { data: null, rawText, contentType, headers };
    }
  }
  return { data: null, rawText, contentType, headers };
}

function envelopeError(data: unknown): ApiError | null {
  if (typeof data !== "object" || data === null || !("error" in data)) return null;
  const err = (data as { error: unknown }).error;
  if (typeof err !== "object" || err === null) return null;
  const code = "code" in err && typeof err.code === "string" ? err.code : "server.error";
  const message =
    "message" in err && typeof err.message === "string" ? err.message : "Request failed.";
  const fields =
    "fields" in err && typeof err.fields === "object" && err.fields !== null
      ? (err.fields as Record<string, string>)
      : {};
  return new ApiError(500, code, message, fields);
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      cache: "no-store",
      credentials: "same-origin",
      headers: {
        ...jsonHeaders,
        "x-tester-sync-client": getSyncClientId(),
        ...init.headers,
      },
    });
  } catch (err: unknown) {
    if (init.signal?.aborted) {
      throw new Error("Request aborted");
    }
    throw new NetworkError();
  }

  const { data, rawText, contentType, headers } = await parseResponsePayload(response);
  const details: ApiErrorDetails = {
    statusText: response.statusText,
    body: rawText,
    contentType,
    headers,
  };
  if (!response.ok) {
    if (response.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("tester:auth-unauthorized"));
    }
    const apiErr = envelopeError(data);
    if (apiErr) {
      throw new ApiError(response.status, apiErr.code, apiErr.message, apiErr.fields, details);
    }
    throw new ApiError(
      response.status,
      `HTTP_${response.status}`,
      summarizeNonJsonError(response.status, response.statusText, contentType, rawText),
      {},
      details,
    );
  }
  return (data ?? {}) as T;
}

const inFlightGets = new Map<string, Promise<unknown>>();

export function get<T>(path: string): Promise<T> {
  const existing = inFlightGets.get(path);
  if (existing) return existing as Promise<T>;
  const promise = request<T>(path, { method: "GET" }).finally(() => {
    inFlightGets.delete(path);
  });
  inFlightGets.set(path, promise);
  return promise;
}

export function post<T>(
  path: string,
  body?: unknown,
  init?: Omit<RequestInit, "method" | "body">,
): Promise<T> {
  return request<T>(path, {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    ...init,
  });
}

export function put<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "PUT", body: JSON.stringify(body) });
}

export function patch<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}

export function del<T>(path: string): Promise<T> {
  return request<T>(path, { method: "DELETE" });
}
