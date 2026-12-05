import type {
  CouchbaseConfig,
  CouchbaseRoute,
  CouchbaseService,
  RouteKind,
  RouteTargetOption,
  RoutingStrategy,
  ScanConsistency,
} from "./api";

export type Scheme = "http" | "https";

export const SERVICE_PORTS: Record<CouchbaseService, Record<Scheme, number>> = {
  query: { http: 8093, https: 18093 },
  analytics: { http: 8095, https: 18095 },
};

export const SERVICE_NAMES: Record<CouchbaseService, string> = {
  query: "Query",
  analytics: "Analytics",
};

/** Paths the Couchbase Web Console uses to proxy each service through port 8091/18091. */
export const PROXY_PATHS: Record<CouchbaseService, string> = {
  query: "/_p/query",
  analytics: "/_p/cbas",
};

const PROXY_PORTS: Record<Scheme, number> = { http: 80, https: 443 };

export const MAX_ROUTES = 8;
const MAX_PATH_CHARS = 200;

/** Well-known Couchbase Server ports, so a route on the wrong service can be named. */
const KNOWN_PORTS: Record<number, { name: string; service?: CouchbaseService }> = {
  8091: { name: "Cluster Manager (Web Console)" },
  18091: { name: "Cluster Manager (Web Console)" },
  8092: { name: "Views" },
  18092: { name: "Views" },
  8093: { name: "Query", service: "query" },
  18093: { name: "Query", service: "query" },
  8094: { name: "Search" },
  18094: { name: "Search" },
  8095: { name: "Analytics", service: "analytics" },
  18095: { name: "Analytics", service: "analytics" },
  8096: { name: "Eventing" },
  18096: { name: "Eventing" },
  8097: { name: "Backup" },
  18097: { name: "Backup" },
  9102: { name: "Index" },
  19102: { name: "Index" },
  11207: { name: "Data (key-value)" },
  11210: { name: "Data (key-value)" },
  22: { name: "SSH" },
};

const otherService = (service: CouchbaseService): CouchbaseService =>
  service === "query" ? "analytics" : "query";

export interface RouteDraft {
  key: number;
  kind: RouteKind;
  /** Direct routes: the full address, including any path prefix. */
  url: string;
  targetId: string;
  /** Tunnel routes: the path prefix sent through the tunnel. */
  path: string;
  label: string;
}

let routeKey = 0;
const nextKey = () => {
  routeKey += 1;
  return routeKey;
};

export function emptyRoute(kind: RouteKind = "direct"): RouteDraft {
  return { key: nextKey(), kind, url: "", targetId: "", path: "", label: "" };
}

export function toDrafts(routes: CouchbaseRoute[]): RouteDraft[] {
  return routes.map((route) => ({
    key: nextKey(),
    kind: route.kind,
    url: route.kind === "direct" ? `${route.url ?? ""}${route.path ?? ""}` : "",
    targetId: route.targetId ?? "",
    path: route.kind === "tunnel" ? (route.path ?? "") : "",
    label: route.label ?? "",
  }));
}

export function fromDrafts(routes: RouteDraft[]): CouchbaseRoute[] {
  return routes.map((route) =>
    route.kind === "direct"
      ? { kind: "direct", url: route.url.trim(), label: route.label.trim() }
      : {
          kind: "tunnel",
          targetId: route.targetId,
          label: route.label.trim(),
          path: route.path.trim(),
        },
  );
}

export type PathResult =
  | { ok: true; basePath: string; servicePath: CouchbaseService | null }
  | { ok: false; message: string };

/** Splits a typed path into a proxy prefix and the service it names, like the server. */
export function parsePath(raw: string): PathResult {
  let path = raw.trim().replace(/\/+$/, "");
  let servicePath: CouchbaseService | null = null;
  for (const service of ["query", "analytics"] as const) {
    const suffix = `/${service}/service`;
    if (path.endsWith(suffix)) {
      path = path.slice(0, -suffix.length).replace(/\/+$/, "");
      servicePath = service;
      break;
    }
    if (path === `/${service}`) {
      path = "";
      servicePath = service;
      break;
    }
  }
  if (!path) return { ok: true, basePath: "", servicePath };
  const segments = path.split("/");
  if (
    path.length > MAX_PATH_CHARS ||
    segments[0] !== "" ||
    segments
      .slice(1)
      .some(
        (part) => part === "" || part === "." || part === ".." || !/^[A-Za-z0-9._~%-]+$/.test(part),
      )
  ) {
    return { ok: false, message: "Use a path prefix such as /_p/query, or leave it out." };
  }
  return { ok: true, basePath: path, servicePath };
}

export interface Address {
  scheme: Scheme;
  host: string;
  port: number;
  /** Proxy prefix in front of `/query/service`, or "" when talking to the node itself. */
  basePath: string;
  /** The service named by a pasted `/query/service` or `/analytics/service` suffix. */
  servicePath: CouchbaseService | null;
}

export type AddressResult = { ok: true; address: Address } | { ok: false; message: string };

/** Parses a node address the same way the server does. */
export function parseAddress(raw: string, service: CouchbaseService): AddressResult {
  const text = raw.trim();
  if (!text) return { ok: false, message: "Enter the node address." };
  const match = /^(?:([a-z][a-z0-9+.-]*):\/\/)?([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(text);
  if (!match) return { ok: false, message: "Enter a host name, IP address, or URL." };
  const scheme = (match[1] ?? "http").toLowerCase();
  const authority = match[2] ?? "";
  if (scheme === "couchbase" || scheme === "couchbases") {
    return {
      ok: false,
      message: "This is a connection string. Use “Paste connection string” to fill every node.",
    };
  }
  if (scheme !== "http" && scheme !== "https") {
    return { ok: false, message: "Use an http:// or https:// address." };
  }
  if (authority.includes("@") || match[4] || match[5]) {
    return {
      ok: false,
      message: "Put credentials in the username and password fields, not the address.",
    };
  }
  const path = parsePath(match[3] ?? "");
  if (!path.ok) return path;
  const hostMatch =
    /^\[([0-9a-f:.]+)\](?::(\d*))?$/i.exec(authority) ?? /^([^:[\]]+)(?::(\d*))?$/.exec(authority);
  const host = hostMatch?.[1]?.trim();
  if (!hostMatch || !host) return { ok: false, message: "Enter a host name or IP address." };
  const portText = hostMatch[2];
  let port = path.basePath ? PROXY_PORTS[scheme] : SERVICE_PORTS[service][scheme];
  if (portText !== undefined) {
    port = Number(portText);
    if (!portText || !Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, message: "Use a port between 1 and 65535." };
    }
  }
  return {
    ok: true,
    address: { scheme, host, port, basePath: path.basePath, servicePath: path.servicePath },
  };
}

export function formatOrigin(address: Pick<Address, "scheme" | "host" | "port">): string {
  const host = address.host.includes(":") ? `[${address.host}]` : address.host;
  return `${address.scheme}://${host}:${address.port}`;
}

export function formatAddress(address: Pick<Address, "scheme" | "host" | "port" | "basePath">) {
  return formatOrigin(address) + address.basePath;
}

export function serviceUrl(address: Address, service: CouchbaseService): string {
  return `${formatAddress(address)}/${service}/service`;
}

export interface RouteFix {
  label: string;
  scheme?: Scheme;
  port?: number;
  basePath?: string;
}

export interface RouteWarning {
  message: string;
  fixes?: RouteFix[];
}

type WarningInput = Pick<Address, "scheme" | "port" | "basePath" | "servicePath">;

/** Explains a port, scheme, or path that cannot reach the service's REST endpoint. */
export function routeWarning(
  service: CouchbaseService,
  address: WarningInput,
): RouteWarning | null {
  const name = SERVICE_NAMES[service];
  const other = otherService(service);
  const ports = SERVICE_PORTS[service];
  const proxy = PROXY_PATHS[service];
  const { basePath } = address;
  if (basePath === PROXY_PATHS[other]) {
    return {
      message: `${basePath} is the Web Console proxy for ${SERVICE_NAMES[other]}. ${name} uses ${proxy}.`,
      fixes: [{ label: `Use ${proxy}`, basePath: proxy }],
    };
  }
  if (basePath === "/ui" || basePath.startsWith("/ui/")) {
    return {
      message: `That is the Web Console page, not an API. If only the console is exposed, use its ${proxy} proxy.`,
      fixes: [{ label: `Use ${proxy}`, basePath: proxy }],
    };
  }
  if (address.servicePath === other) {
    return {
      message: `That path belongs to ${SERVICE_NAMES[other]}. Tester will call /${service}/service here.`,
    };
  }
  if (basePath) return null;
  const known = KNOWN_PORTS[address.port];
  if (known && known.service !== service) {
    const fixScheme: Scheme = address.port >= 10000 ? "https" : address.scheme;
    const fixes: RouteFix[] = [
      { label: `Use port ${ports[fixScheme]}`, scheme: fixScheme, port: ports[fixScheme] },
    ];
    let message = `Port ${address.port} is the ${known.name} service, not ${name}. ${name} listens on ${ports.http}, or ${ports.https} with TLS.`;
    if (address.port === 8091 || address.port === 18091) {
      message += ` If only the console port is reachable, add its ${proxy} proxy path.`;
      fixes.push({ label: `Add ${proxy}`, basePath: proxy });
    }
    return { message, fixes };
  }
  if (address.port === ports.https && address.scheme === "http") {
    return {
      message: `Port ${ports.https} only accepts TLS. Use https://.`,
      fixes: [{ label: "Use https", scheme: "https" }],
    };
  }
  if (address.port === ports.http && address.scheme === "https") {
    return {
      message: `Port ${ports.http} is plain HTTP. Use http://, or port ${ports.https} for TLS.`,
      fixes: [{ label: `Use https on ${ports.https}`, port: ports.https }],
    };
  }
  return null;
}

export function targetWarning(
  service: CouchbaseService,
  target: RouteTargetOption | undefined,
  path: string,
): RouteWarning | null {
  if (!target?.targetPort) return null;
  const parsed = parsePath(path);
  const warning = routeWarning(service, {
    scheme: target.protocol === "https" ? "https" : "http",
    port: target.targetPort,
    basePath: parsed.ok ? parsed.basePath : "",
    servicePath: null,
  });
  if (!warning) return null;
  const pathFixes = (warning.fixes ?? []).filter((fix) => fix.basePath !== undefined);
  return {
    message: pathFixes.length ? warning.message : `${warning.message} Edit the target in Tunnels.`,
    fixes: pathFixes,
  };
}

/** Applies a quick fix to a direct route address, keeping the host. */
export function applyFix(raw: string, service: CouchbaseService, fix: RouteFix): string {
  const parsed = parseAddress(raw, service);
  if (!parsed.ok) return raw;
  const { label: _label, ...patch } = fix;
  return formatAddress({ ...parsed.address, ...patch });
}

/**
 * Turns `couchbase(s)://host1,host2` or `http(s)://host:port[/prefix]` into direct routes.
 * Ports in `couchbase://` strings are data-service ports, so they are never reused.
 */
export function routesFromConnectionString(
  text: string,
  service: CouchbaseService,
): CouchbaseRoute[] | null {
  const match = /^(couchbases?|https?):\/\/([^/?#]+)([^?#]*)/i.exec(text.trim());
  if (!match) return null;
  const scheme = (match[1] ?? "").toLowerCase();
  const isHttp = scheme.startsWith("http");
  const httpScheme: Scheme = scheme === "couchbases" || scheme === "https" ? "https" : "http";
  const path = isHttp ? parsePath(match[3] ?? "") : null;
  if (path && !path.ok) return null;
  let basePath = path?.ok ? path.basePath : "";
  if (basePath === "/ui" || basePath.startsWith("/ui/")) {
    basePath = "";
  } else if (basePath === PROXY_PATHS.query || basePath === PROXY_PATHS.analytics) {
    basePath = PROXY_PATHS[service];
  }
  const pathService = path?.ok ? path.servicePath : null;
  const hosts = (match[2] ?? "")
    .replace(/^[^@]*@/, "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (hosts.length === 0) return null;
  const routes: CouchbaseRoute[] = [];
  for (const entry of hosts.slice(0, MAX_ROUTES)) {
    const hostMatch = /^\[([^\]]+)\](?::(\d+))?$/.exec(entry) ?? /^([^:]+)(?::(\d+))?$/.exec(entry);
    const host = hostMatch?.[1];
    if (!host) return null;
    const explicit = isHttp && hostMatch[2] ? Number(hostMatch[2]) : null;
    let port = basePath ? PROXY_PORTS[httpScheme] : SERVICE_PORTS[service][httpScheme];
    if (explicit && basePath) {
      port = explicit;
    } else if (explicit) {
      const known = KNOWN_PORTS[explicit];
      const portService = known ? known.service : (pathService ?? "query");
      if (portService === service) port = explicit;
    }
    routes.push({
      kind: "direct",
      url: formatAddress({ scheme: httpScheme, host, port, basePath }),
      label: "",
    });
  }
  return routes;
}

/** The Analytics endpoint on the same node or proxy as a Query endpoint. */
function analyticsTwin(address: Address): Address {
  if (address.basePath === PROXY_PATHS.query) {
    return { ...address, basePath: PROXY_PATHS.analytics, servicePath: null };
  }
  if (address.basePath) return { ...address, servicePath: null };
  const port =
    address.port === SERVICE_PORTS.query.http || address.port === SERVICE_PORTS.query.https
      ? SERVICE_PORTS.analytics[address.scheme]
      : address.port;
  return { ...address, port, servicePath: null };
}

/** Analytics routes on the same nodes as the Query routes. */
export function sameNodeAnalytics(queryRoutes: RouteDraft[]): CouchbaseRoute[] | null {
  const routes: CouchbaseRoute[] = [];
  for (const route of queryRoutes) {
    if (route.kind !== "direct") return null;
    const parsed = parseAddress(route.url, "query");
    if (!parsed.ok) return null;
    routes.push({
      kind: "direct",
      url: formatAddress(analyticsTwin(parsed.address)),
      label: route.label.trim(),
    });
  }
  return routes;
}

/** Whether saved Analytics routes are exactly the Query nodes' Analytics endpoints. */
export function usesSameNodes(query: CouchbaseRoute[], analytics: CouchbaseRoute[]): boolean {
  const derived = sameNodeAnalytics(toDrafts(query));
  if (!derived || derived.length !== analytics.length) return false;
  return derived.every((route, index) => {
    const saved = analytics[index];
    if (saved?.kind !== "direct") return false;
    const parsed = parseAddress(`${saved.url ?? ""}${saved.path ?? ""}`, "analytics");
    return parsed.ok && formatAddress(parsed.address) === route.url && saved.label === route.label;
  });
}

export interface FormState {
  name: string;
  username: string;
  password: string;
  editing: boolean;
  bucket: string;
  scope: string;
  readonly: boolean;
  queryRoutes: RouteDraft[];
  analyticsEnabled: boolean;
  analyticsSameNodes: boolean;
  analyticsRoutes: RouteDraft[];
  strategy: RoutingStrategy;
  consistency: ScanConsistency;
  parallelism: string;
  timeoutSeconds: string;
  tlsVerify: boolean;
  caCertificate: string;
}

export function analyticsRoutesFor(state: FormState): CouchbaseRoute[] | null {
  if (!state.analyticsEnabled) return null;
  if (state.analyticsSameNodes) return sameNodeAnalytics(state.queryRoutes) ?? [];
  return fromDrafts(state.analyticsRoutes);
}

export function buildConfig(state: FormState): CouchbaseConfig {
  const tls = { tlsVerify: state.tlsVerify, caCertificate: state.caCertificate.trim() || null };
  const parallelism = Number.parseInt(state.parallelism, 10);
  const analytics = analyticsRoutesFor(state);
  return {
    username: state.username.trim(),
    query: { routes: fromDrafts(state.queryRoutes), ...tls },
    analytics: analytics ? { routes: analytics, ...tls } : null,
    bucket: state.bucket.trim() || null,
    scope: state.scope.trim() || null,
    readonly: state.readonly,
    timeoutSeconds: Number.parseInt(state.timeoutSeconds, 10) || 30,
    routing: {
      strategy: state.strategy,
      scanConsistency: state.consistency,
      maxParallelism: Number.isFinite(parallelism) ? parallelism : null,
    },
  };
}

function routeErrors(
  service: CouchbaseService,
  routes: RouteDraft[],
  errors: Record<string, string>,
) {
  routes.forEach((route, index) => {
    const prefix = `${service}.routes.${index}`;
    if (route.kind === "tunnel") {
      if (!route.targetId) errors[`${prefix}.targetId`] = "Choose a tunnel target.";
      const path = parsePath(route.path);
      if (!path.ok) errors[`${prefix}.path`] = path.message;
      return;
    }
    const parsed = parseAddress(route.url, service);
    if (!parsed.ok) errors[`${prefix}.url`] = parsed.message;
  });
}

/** Client-side checks with the same field keys the server uses. */
export function validateForm(state: FormState, mode: "save" | "test"): Record<string, string> {
  const errors: Record<string, string> = {};
  if (mode === "save" && !state.name.trim()) errors.name = "Enter a connection name.";
  if (!state.username.trim()) errors.username = "Enter the Couchbase username.";
  if (!state.editing && !state.password) errors.password = "Enter the Couchbase password.";
  if (state.scope.trim() && !state.bucket.trim()) errors.scope = "Choose a bucket before a scope.";
  routeErrors("query", state.queryRoutes, errors);
  if (state.analyticsEnabled) {
    if (state.analyticsSameNodes) {
      if (state.queryRoutes.some((route) => route.kind === "tunnel")) {
        errors["analytics.routes"] = "Tunnel routes can't be reused. Add Analytics routes below.";
      }
    } else {
      routeErrors("analytics", state.analyticsRoutes, errors);
    }
  }
  const timeout = Number(state.timeoutSeconds);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 600) {
    errors.timeoutSeconds = "Use a timeout between 1 and 600 seconds.";
  }
  if (state.parallelism.trim()) {
    const value = Number(state.parallelism);
    if (!Number.isInteger(value) || value < 1 || value > 64) {
      errors["routing.maxParallelism"] = "Use a parallelism between 1 and 64.";
    }
  }
  return errors;
}

export function defaultTargetName(service: CouchbaseService, address: Address): string {
  const host = address.host.includes(":") ? `[${address.host}]` : address.host;
  return `Couchbase ${SERVICE_NAMES[service]} ${host}:${address.port}`.slice(0, 80);
}
