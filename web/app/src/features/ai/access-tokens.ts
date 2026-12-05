import { get, post } from "@/api/client";

export type AccessTokenScope = { name: string; description: string };

export type AccessTokenListItem = {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
};

export type CreateAccessTokenResponse = {
  token: Record<string, unknown>;
  secret: string;
};

export const accessTokenApi = {
  scopes: () =>
    get<{ scopes: AccessTokenScope[] }>("/api/access-tokens/scopes").then((r) => r.scopes),
  list: () => get<{ tokens: AccessTokenListItem[] }>("/api/access-tokens").then((r) => r.tokens),
  create: (name: string, scopes: string[], expiresInDays: number) =>
    post<CreateAccessTokenResponse>("/api/access-tokens", { name, scopes, expiresInDays }),
  revoke: (id: string) => post<{ ok: boolean }>(`/api/access-tokens/${id}/revoke`, {}),
};

export const MCP_PROTOCOL = "2025-03-26";

export const TOKEN_PRESETS: { id: string; label: string; description: string; scopes: string[] }[] =
  [
    {
      id: "discover",
      label: "Discover only",
      description: "List tools without executing them.",
      scopes: ["auth.me", "mcp.discover"],
    },
    {
      id: "read",
      label: "Read & query",
      description: "Databases, API Client, tunnels — no writes.",
      scopes: [
        "auth.me",
        "mcp.discover",
        "workbook.private",
        "workbook.team",
        "database.query",
        "api.client",
        "tunnel.use",
        "loadtest.read",
        "tools.execute",
      ],
    },
    {
      id: "agent",
      label: "Full agent",
      description: "Everything a personal access token can grant, including writes where allowed.",
      scopes: [
        "auth.me",
        "mcp.discover",
        "workbook.private",
        "workbook.team",
        "database.query",
        "database.write",
        "api.client",
        "api.write",
        "tunnel.use",
        "http.request",
        "loadtest.read",
        "tools.execute",
        "mail.send",
      ],
    },
  ];
