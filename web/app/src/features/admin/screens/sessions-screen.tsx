import { useNavigate, useSearch } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import { apiErrorState } from "../../auth/form";
import {
  type AdminAccessTokenListResponse,
  type AdminAccessTokenRow,
  adminApi,
  type AdminSessionListResponse,
  type AdminSessionRow,
  formatRelativeTime,
} from "../api";
import { type AdminColumn, AdminDataTable, DataTableToolbar } from "../components/data-table";
import type { AdminListSearch } from "../search";

export function AdminSessionsScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as AdminListSearch;
  const activeTab = search.tab === "tokens" ? "tokens" : "sessions";
  const page = search.page ?? 1;
  const pageSize = search.pageSize ?? 25;
  const q = search.q ?? "";
  const includeInactive = Boolean(search.includeInactive);

  const [sessionsData, setSessionsData] = useState<AdminSessionListResponse | null>(null);
  const [tokensData, setTokensData] = useState<AdminAccessTokenListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(q);

  const updateSearch = useCallback(
    (patch: Partial<AdminListSearch>) => {
      void navigate({ to: "/admin/sessions", search: { ...search, ...patch } });
    },
    [navigate, search],
  );

  useEffect(() => {
    setSearchInput(q);
  }, [q]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput !== q) updateSearch({ q: searchInput || undefined, page: undefined });
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput, q, updateSearch]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    if (activeTab === "tokens") {
      adminApi
        .listTokens({ page, pageSize, q, includeInactive })
        .then(setTokensData)
        .catch((err: unknown) =>
          setError(apiErrorState(err).formMessage ?? "Failed to load tokens."),
        )
        .finally(() => setLoading(false));
    } else {
      adminApi
        .listSessions({ page, pageSize, q, includeInactive })
        .then(setSessionsData)
        .catch((err: unknown) =>
          setError(apiErrorState(err).formMessage ?? "Failed to load sessions."),
        )
        .finally(() => setLoading(false));
    }
  }, [activeTab, page, pageSize, q, includeInactive]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRevokeSession = async (id: string) => {
    try {
      await adminApi.revokeSession(id);
      toast.success("Session revoked.");
      load();
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to revoke session.");
    }
  };

  const handlePrune = async () => {
    try {
      const res = await adminApi.pruneSessions();
      toast.success(`Pruned ${res.revokedCount} expired/old session${res.revokedCount === 1 ? "" : "s"}.`);
      load();
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to prune sessions.");
    }
  };

  const handleRevokeToken = async (id: string) => {
    try {
      await adminApi.revokeToken(id);
      toast.success("Access token revoked.");
      load();
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to revoke token.");
    }
  };

  const sessionColumns: AdminColumn<AdminSessionRow>[] = [
    {
      id: "user",
      header: "Account",
      cell: (row) => (
        <div className="flex flex-col">
          <span className="text-label text-primary">{row.userName ?? "Unassigned"}</span>
          <span className="text-caption text-secondary">{row.userEmail ?? row.id}</span>
        </div>
      ),
    },
    {
      id: "stage",
      header: "Stage",
      cell: (row) => <Badge variant={row.stage === "full" ? "good" : "warn"}>{row.stage}</Badge>,
    },
    {
      id: "team",
      header: "Team",
      className: "text-caption text-secondary",
      cell: (row) => row.teamName ?? "—",
    },
    {
      id: "client",
      header: "Client",
      cell: (row) => (
        <div className="flex max-w-[260px] flex-col">
          <span className="truncate text-caption text-primary">{row.userAgent ?? "Unknown"}</span>
          <span className="font-mono text-[11px] text-secondary">{row.clientIp ?? "—"}</span>
        </div>
      ),
    },
    {
      id: "lastSeen",
      header: "Last Seen",
      className: "tabular-nums text-caption text-secondary whitespace-nowrap",
      cell: (row) => formatRelativeTime(row.lastSeenAt),
    },
    {
      id: "expires",
      header: "Expires",
      className: "tabular-nums text-caption text-secondary whitespace-nowrap",
      cell: (row) =>
        row.revokedAt ? <Badge variant="bad">revoked</Badge> : formatRelativeTime(row.expiresAt),
    },
    {
      id: "actions",
      header: "",
      className: "text-right",
      cell: (row) =>
        !row.revokedAt && (
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              void handleRevokeSession(row.id);
            }}
          >
            <Trash2 className="size-13" />
            Revoke
          </Button>
        ),
    },
  ];

  const tokenColumns: AdminColumn<AdminAccessTokenRow>[] = [
    {
      id: "name",
      header: "Token",
      cell: (row) => (
        <div className="flex flex-col">
          <span className="text-label-strong text-primary">{row.name}</span>
          <span className="font-mono text-[11px] text-secondary">{row.tokenPrefix}…</span>
        </div>
      ),
    },
    {
      id: "owner",
      header: "Owner / Team",
      cell: (row) => (
        <div className="flex flex-col">
          <span className="text-caption text-primary">{row.userEmail}</span>
          <span className="text-[11px] text-secondary">{row.teamName}</span>
        </div>
      ),
    },
    {
      id: "scopes",
      header: "Scopes",
      cell: (row) => (
        <div className="flex flex-wrap gap-4 max-w-[260px]">
          {row.scopes.slice(0, 3).map((sc) => (
            <Badge key={sc} variant="outline">
              {sc}
            </Badge>
          ))}
          {row.scopes.length > 3 && <Badge variant="secondary">+{row.scopes.length - 3}</Badge>}
        </div>
      ),
    },
    {
      id: "lastUsed",
      header: "Last Used",
      className: "tabular-nums text-caption text-secondary whitespace-nowrap",
      cell: (row) => formatRelativeTime(row.lastUsedAt),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) =>
        row.revokedAt ? (
          <Badge variant="bad">revoked</Badge>
        ) : row.expiresAt <= Date.now() ? (
          <Badge variant="secondary">expired</Badge>
        ) : (
          <Badge variant="good">active</Badge>
        ),
    },
    {
      id: "actions",
      header: "",
      className: "text-right",
      cell: (row) =>
        !row.revokedAt && (
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              void handleRevokeToken(row.id);
            }}
          >
            <Trash2 className="size-13" />
            Revoke
          </Button>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-14">
      <Tabs
        value={activeTab}
        onValueChange={(key) =>
          updateSearch({
            tab: key === "tokens" ? "tokens" : undefined,
            page: undefined,
            q: undefined,
          })
        }
      >
        <TabsList>
          <TabsTrigger value="sessions">Browser Sessions</TabsTrigger>
          <TabsTrigger value="tokens">Personal Access Tokens (PATs)</TabsTrigger>
        </TabsList>
      </Tabs>

      <DataTableToolbar
        search={searchInput}
        searchPlaceholder={
          activeTab === "tokens" ? "Search token name, prefix, email…" : "Search email, IP, agent…"
        }
        onSearchChange={setSearchInput}
        onRefresh={load}
        refreshing={loading}
        actions={
          <div className="flex items-center gap-8">
            <div className="flex items-center gap-8">
              <Switch
                checked={includeInactive}
                onCheckedChange={(checked) =>
                  updateSearch({ includeInactive: checked || undefined, page: undefined })
                }
                aria-label="Show inactive"
              />
              <span className="text-caption text-secondary">Show inactive</span>
            </div>
            {activeTab === "sessions" && (
              <Button variant="outline" size="sm" onClick={() => void handlePrune()}>
                Prune expired
              </Button>
            )}
          </div>
        }
      />

      {activeTab === "sessions" ? (
        <AdminDataTable
          rows={sessionsData?.items ?? []}
          columns={sessionColumns}
          getRowId={(r) => r.id}
          loading={loading}
          error={error}
          meta={sessionsData?.meta}
          onPageChange={(p) => updateSearch({ page: p > 1 ? p : undefined })}
          onPageSizeChange={(ps) =>
            updateSearch({ pageSize: ps !== 25 ? ps : undefined, page: undefined })
          }
          emptyTitle="No sessions found"
        />
      ) : (
        <AdminDataTable
          rows={tokensData?.items ?? []}
          columns={tokenColumns}
          getRowId={(r) => r.id}
          loading={loading}
          error={error}
          meta={tokensData?.meta}
          onPageChange={(p) => updateSearch({ page: p > 1 ? p : undefined })}
          onPageSizeChange={(ps) =>
            updateSearch({ pageSize: ps !== 25 ? ps : undefined, page: undefined })
          }
          emptyTitle="No access tokens found"
        />
      )}
    </div>
  );
}
