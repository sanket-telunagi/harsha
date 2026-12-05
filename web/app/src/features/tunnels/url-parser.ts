import { DEFAULT_PORT, type TargetProtocol } from "./api";

export interface ParsedTargetEndpoint {
  protocol: TargetProtocol;
  host: string;
  port: number;
  databaseName?: string;
  username?: string;
  password?: string;
  path?: string;
}

export function parseTargetEndpoint(rawInput: string): ParsedTargetEndpoint | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Check for scheme
  const schemeMatch = trimmed.match(/^([a-zA-Z0-9+-]+):\/\/(.*)$/);
  if (schemeMatch && schemeMatch[1] && schemeMatch[2]) {
    const rawScheme = schemeMatch[1].toLowerCase();
    const rest = schemeMatch[2];

    let protocol: TargetProtocol = "tcp";
    let defaultPort: number | undefined;
    if (rawScheme === "http") protocol = "http";
    else if (rawScheme === "https") protocol = "https";
    else if (rawScheme === "couchbase") {
      protocol = "http";
      defaultPort = 8093;
    } else if (rawScheme === "couchbases") {
      protocol = "https";
      defaultPort = 18093;
    } else if (rawScheme === "postgres" || rawScheme === "postgresql") protocol = "postgres";
    else if (rawScheme === "mysql") protocol = "mysql";
    else if (rawScheme === "tcp" || rawScheme === "ssh") protocol = "tcp";

    try {
      const parsed = new URL(`http://${rest}`);
      const host = parsed.hostname;
      if (!host) return null;

      const fallbackPort = defaultPort ?? DEFAULT_PORT[protocol];
      const port = parsed.port ? Number(parsed.port) : fallbackPort;
      const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
      const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
      const dbName =
        (protocol === "postgres" || protocol === "mysql") && parsed.pathname.length > 1
          ? parsed.pathname.slice(1).split("/")[0]
          : undefined;

      return {
        protocol,
        host,
        port: port || fallbackPort,
        databaseName: dbName,
        username,
        password,
        path: parsed.pathname !== "/" ? parsed.pathname : undefined,
      };
    } catch {
      const authHostMatch = rest.match(/^(?:([^:]+)(?::([^@]+))?@)?([^:/]+)(?::(\d+))?(.*)$/);
      if (authHostMatch && authHostMatch[3]) {
        const user = authHostMatch[1];
        const pass = authHostMatch[2];
        const host = authHostMatch[3];
        const portStr = authHostMatch[4];
        const pathStr = authHostMatch[5];
        return {
          protocol,
          host,
          port: portStr ? Number(portStr) : DEFAULT_PORT[protocol],
          username: user,
          password: pass,
          databaseName:
            (protocol === "postgres" || protocol === "mysql") && pathStr && pathStr.length > 1
              ? pathStr.slice(1).split("/")[0]
              : undefined,
          path: pathStr,
        };
      }
    }
  }

  // Without scheme: e.g. "internal-db.corp:5432" or "10.0.0.15:8080" or "web.internal"
  const hostPortMatch = trimmed.match(/^([^:/]+)(?::(\d+))?(\/.*)?$/);
  if (hostPortMatch && hostPortMatch[1]) {
    const host = hostPortMatch[1];
    const portStr = hostPortMatch[2];
    const pathStr = hostPortMatch[3];
    const port = portStr ? Number(portStr) : undefined;

    let protocol: TargetProtocol = "tcp";
    if (port === 80) protocol = "http";
    else if (port === 443) protocol = "https";
    else if (port === 5432) protocol = "postgres";
    else if (port === 3306) protocol = "mysql";
    else if (host.startsWith("http") || host.includes("web") || host.includes("api")) {
      protocol = "http";
    }

    return {
      protocol,
      host,
      port: port ?? DEFAULT_PORT[protocol],
      path: pathStr,
    };
  }

  return null;
}
