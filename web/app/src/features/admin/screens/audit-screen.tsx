import { useNavigate, useSearch } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiErrorState } from "../../auth/form";
import {
  adminApi,
  type AdminAuditEventRow,
  type AdminAuditListResponse,
} from "../api";
import { type AdminColumn, AdminDataTable, DataTableToolbar } from "../components/data-table";
import { DetailDrawer } from "../components/detail-drawer";
import { DiffViewer } from "../components/diff-viewer";
import type { AdminListSearch } from "../search";

function outcomeVariant(outcome: AdminAuditEventRow["outcome"]): "good" | "warn" | "bad" {
  if (outcome === "success") return "good";
  if (outcome === "denied") return "warn";
  return "bad";
}

export function AdminAuditScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as AdminListSearch;
  const page = search.page ?? 1;
  const pageSize = search.pageSize ?? 25;
  const q = search.q ?? "";
  const action = search.action ?? "";
  const outcome = search.outcome ?? "";

  const [data, setData] = useState<AdminAuditListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(q);
  const [selected, setSelected] = useState<AdminAuditEventRow | null>(null);

  const updateSearch = useCallback(
    (patch: Partial<AdminListSearch>) => {
      void navigate({ to: "/admin/audit", search: { ...search, ...patch } });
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
    adminApi
      .listAudit({ page, pageSize, q, action, outcome })
      .then(setData)
      .catch((err: unknown) => {
        setError(apiErrorState(err).formMessage ?? "Failed to load audit events.");
      })
      .finally(() => setLoading(false));
  }, [page, pageSize, q, action, outcome]);

  useEffect(() => {
    load();
  }, [load]);

  const columns: AdminColumn<AdminAuditEventRow>[] = [
    {
      id: "time",
      header: "Timestamp",
      className: "font-mono text-[11px] text-secondary whitespace-nowrap tabular-nums",
      cell: (row) => new Date(row.occurredAt).toLocaleString(),
    },
    {
      id: "action",
      header: "Action",
      cell: (row) => <span className="font-mono text-caption text-primary">{row.action}</span>,
    },
    {
      id: "outcome",
      header: "Outcome",
      cell: (row) => <Badge variant={outcomeVariant(row.outcome)}>{row.outcome}</Badge>,
    },
    {
      id: "actor",
      header: "Actor",
      className: "text-caption text-primary",
      cell: (row) => row.actorEmail ?? row.actorUserId ?? "system",
    },
    {
      id: "team",
      header: "Team",
      className: "text-caption text-secondary",
      cell: (row) => row.teamName ?? row.teamId ?? "—",
    },
    {
      id: "ip",
      header: "IP",
      className: "font-mono text-[11px] text-secondary",
      cell: (row) => row.clientIp ?? "—",
    },
  ];

  const hasFilters = Boolean(q || action || outcome);
  const beforeObj =
    selected?.details && typeof selected.details.before === "object"
      ? (selected.details.before as Record<string, unknown>)
      : null;
  const afterObj =
    selected?.details && typeof selected.details.after === "object"
      ? (selected.details.after as Record<string, unknown>)
      : null;

  return (
    <div className="flex flex-col gap-14">
      <DataTableToolbar
        search={searchInput}
        searchPlaceholder="Search action, request ID, email, details…"
        onSearchChange={setSearchInput}
        filters={[
          {
            id: "outcome",
            label: "Outcome",
            value: outcome,
            options: [
              { label: "Success", value: "success" },
              { label: "Denied", value: "denied" },
              { label: "Error", value: "error" },
            ],
            onChange: (val) => updateSearch({ outcome: val || undefined, page: undefined }),
          },
          {
            id: "action",
            label: "Action",
            value: action,
            options: (data?.actions ?? []).map((a) => ({ label: a, value: a })),
            onChange: (val) => updateSearch({ action: val || undefined, page: undefined }),
          },
        ]}
        hasActiveFilters={hasFilters}
        onResetFilters={() => {
          setSearchInput("");
          updateSearch({ q: undefined, action: undefined, outcome: undefined, page: undefined });
        }}
        onRefresh={load}
        refreshing={loading}
        actions={
          <div className="flex items-center gap-6">
            <a
              href={adminApi.auditExportUrl("csv", { q, action, outcome })}
              className="inline-flex h-28 items-center gap-6 rounded-md border border-line-strong bg-field px-10 text-label font-medium text-primary hover:bg-subtle"
            >
              <Download className="size-13" />
              CSV
            </a>
            <a
              href={adminApi.auditExportUrl("json", { q, action, outcome })}
              className="inline-flex h-28 items-center gap-6 rounded-md border border-line-strong bg-field px-10 text-label font-medium text-primary hover:bg-subtle"
            >
              <Download className="size-13" />
              JSON
            </a>
          </div>
        }
      />

      <AdminDataTable
        rows={data?.items ?? []}
        columns={columns}
        getRowId={(r) => r.id}
        loading={loading}
        error={error}
        meta={data?.meta}
        onPageChange={(p) => updateSearch({ page: p > 1 ? p : undefined })}
        onPageSizeChange={(ps) =>
          updateSearch({ pageSize: ps !== 25 ? ps : undefined, page: undefined })
        }
        onRowClick={setSelected}
        emptyTitle="No audit events matched"
      />

      <DetailDrawer
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={selected ? selected.action : "Audit Event"}
        description={
          selected ? `${new Date(selected.occurredAt).toLocaleString()} · ${selected.id}` : ""
        }
        footer={
          <Button variant="outline" onClick={() => setSelected(null)}>
            Close
          </Button>
        }
      >
        {selected && (
          <div className="flex flex-col gap-16">
            <div className="grid grid-cols-2 gap-10 rounded-lg border border-line bg-subtle/40 p-12 text-caption">
              <div>
                <span className="text-secondary">Outcome</span>
                <div className="mt-4">
                  <Badge variant={outcomeVariant(selected.outcome)}>{selected.outcome}</Badge>
                </div>
              </div>
              <div>
                <span className="text-secondary">Credential</span>
                <div className="mt-4 font-mono text-primary">{selected.credential ?? "—"}</div>
              </div>
              <div>
                <span className="text-secondary">Actor</span>
                <div className="mt-4 text-primary">
                  {selected.actorEmail ?? selected.actorUserId ?? "system"}
                </div>
              </div>
              <div>
                <span className="text-secondary">Client IP (anonymized)</span>
                <div className="mt-4 font-mono text-primary">{selected.clientIp ?? "—"}</div>
              </div>
              <div className="col-span-2">
                <span className="text-secondary">Request ID</span>
                <div className="mt-4 font-mono text-primary select-all">{selected.requestId}</div>
              </div>
            </div>

            {(beforeObj || afterObj) && (
              <section className="flex flex-col gap-8">
                <h3 className="text-eyebrow uppercase tracking-[0.05em] text-secondary">
                  Changes (Before → After)
                </h3>
                <DiffViewer before={beforeObj} after={afterObj} />
              </section>
            )}

            <section className="flex flex-col gap-8">
              <h3 className="text-eyebrow uppercase tracking-[0.05em] text-secondary">
                Raw Details JSON
              </h3>
              <pre className="max-h-[300px] overflow-auto rounded-lg border border-line bg-subtle p-12 font-mono text-[11px] text-primary">
                {JSON.stringify(selected.details, null, 2)}
              </pre>
            </section>
          </div>
        )}
      </DetailDrawer>
    </div>
  );
}
