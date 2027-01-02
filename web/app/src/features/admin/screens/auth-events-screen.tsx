import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { apiErrorState } from "../../auth/form";
import {
  adminApi,
  type AdminAuthAttemptListResponse,
  type AdminAuthAttemptRow,
} from "../api";
import { AuthAttemptsChart } from "../components/auth-attempts-chart";
import { type AdminColumn, AdminDataTable, DataTableToolbar } from "../components/data-table";
import type { AdminListSearch } from "../search";

export function AdminAuthEventsScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as AdminListSearch;
  const page = search.page ?? 1;
  const pageSize = search.pageSize ?? 25;
  const q = search.q ?? "";
  const kind = search.kind ?? "";
  const succeeded = search.succeeded ?? "";

  const [data, setData] = useState<AdminAuthAttemptListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(q);

  const updateSearch = useCallback(
    (patch: Partial<AdminListSearch>) => {
      void navigate({ to: "/admin/auth-events", search: { ...search, ...patch } });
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
      .listAuthAttempts({ page, pageSize, q, kind, succeeded })
      .then(setData)
      .catch((err: unknown) => {
        setError(apiErrorState(err).formMessage ?? "Failed to load auth attempts.");
      })
      .finally(() => setLoading(false));
  }, [page, pageSize, q, kind, succeeded]);

  useEffect(() => {
    load();
  }, [load]);

  const columns: AdminColumn<AdminAuthAttemptRow>[] = [
    {
      id: "time",
      header: "Time",
      className: "font-mono text-[11px] text-secondary whitespace-nowrap tabular-nums",
      cell: (row) => new Date(row.attemptedAt).toLocaleString(),
    },
    {
      id: "kind",
      header: "Kind",
      cell: (row) => <Badge variant="outline">{row.kind}</Badge>,
    },
    {
      id: "result",
      header: "Result",
      cell: (row) => (
        <Badge variant={row.succeeded ? "good" : "bad"}>
          {row.succeeded ? "succeeded" : "failed"}
        </Badge>
      ),
    },
    {
      id: "subject",
      header: "Subject",
      className: "text-caption text-primary",
      cell: (row) => row.subject,
    },
    {
      id: "ip",
      header: "Client IP (anonymized)",
      className: "font-mono text-[11px] text-secondary",
      cell: (row) => row.clientIp,
    },
  ];

  const hasFilters = Boolean(q || kind || succeeded);

  return (
    <div className="flex flex-col gap-16">
      <section className="flex flex-col gap-10 rounded-lg border border-line bg-field p-16">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-label-strong text-primary">Auth Attempt Timeline (24h)</h2>
            <p className="text-caption text-secondary">
              Spots credential-stuffing spikes and MFA failure bursts.
            </p>
          </div>
        </div>
        <AuthAttemptsChart buckets={data?.buckets ?? []} height={190} />
      </section>

      <DataTableToolbar
        search={searchInput}
        searchPlaceholder="Search subject email or anonymized IP…"
        onSearchChange={setSearchInput}
        filters={[
          {
            id: "kind",
            label: "Kind",
            value: kind,
            options: [
              { label: "Sign in", value: "sign_in" },
              { label: "MFA", value: "mfa" },
              { label: "Reset", value: "reset" },
              { label: "Setup", value: "setup" },
            ],
            onChange: (val) => updateSearch({ kind: val || undefined, page: undefined }),
          },
          {
            id: "succeeded",
            label: "Result",
            value: succeeded,
            options: [
              { label: "Succeeded", value: "true" },
              { label: "Failed", value: "false" },
            ],
            onChange: (val) => updateSearch({ succeeded: val || undefined, page: undefined }),
          },
        ]}
        hasActiveFilters={hasFilters}
        onResetFilters={() => {
          setSearchInput("");
          updateSearch({ q: undefined, kind: undefined, succeeded: undefined, page: undefined });
        }}
        onRefresh={load}
        refreshing={loading}
      />

      <AdminDataTable
        rows={data?.items ?? []}
        columns={columns}
        getRowId={(r) => String(r.id)}
        loading={loading}
        error={error}
        meta={data?.meta}
        onPageChange={(p) => updateSearch({ page: p > 1 ? p : undefined })}
        onPageSizeChange={(ps) =>
          updateSearch({ pageSize: ps !== 25 ? ps : undefined, page: undefined })
        }
        emptyTitle="No authentication attempts found"
      />
    </div>
  );
}
