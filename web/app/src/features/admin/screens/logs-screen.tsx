import { useNavigate, useSearch } from "@tanstack/react-router";
import { Radio, Settings2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import { apiErrorState } from "../../auth/form";
import {
  adminApi,
  formatBytes,
  type LogSettings,
  type RequestLogEntry,
  type RequestLogListResponse,
  type RequestLogStatsBucket,
} from "../api";
import { AdminField, AdminSelect } from "../components/admin-primitives";
import { type AdminColumn, AdminDataTable, DataTableToolbar } from "../components/data-table";
import { DetailDrawer } from "../components/detail-drawer";
import { RequestsTimelineChart } from "../components/latency-trend-chart";
import { ReauthDialog } from "../components/reauth-dialog";
import { LatencyTrendChart } from "../components/requests-latency-chart";
import type { AdminListSearch } from "../search";

function statusVariant(status: number): "good" | "info" | "warn" | "bad" {
  if (status >= 500) return "bad";
  if (status >= 400) return "warn";
  if (status >= 300) return "info";
  return "good";
}

export function AdminLogsScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as AdminListSearch & {
    method?: string;
    level?: string;
  };
  const page = search.page ?? 1;
  const pageSize = search.pageSize ?? 50;
  const q = search.q ?? "";
  const status = search.status ?? "";
  const method = search.method ?? "";
  const level = search.level ?? "";

  const [data, setData] = useState<RequestLogListResponse | null>(null);
  const [buckets, setBuckets] = useState<RequestLogStatsBucket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(q);
  const [selected, setSelected] = useState<RequestLogEntry | null>(null);

  const [live, setLive] = useState(false);
  const [liveRows, setLiveRows] = useState<RequestLogEntry[]>([]);
  const esRef = useRef<EventSource | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [logSettings, setLogSettings] = useState<LogSettings>({
    maxDays: 14,
    minLevel: "info",
    logIp: true,
    logAuthId: true,
  });
  const [savingSettings, setSavingSettings] = useState(false);

  const [truncateOpen, setTruncateOpen] = useState(false);
  const [truncateBusy, setTruncateBusy] = useState(false);
  const [truncateErr, setTruncateErr] = useState<string | null>(null);

  const updateSearch = useCallback(
    (patch: Record<string, string | number | undefined>) => {
      void navigate({
        to: "/admin/logs",
        search: { ...search, ...patch },
      });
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
    Promise.all([
      adminApi.listLogs({ page, pageSize, q, status, method, level }),
      adminApi.getLogStats({ q, status, method, level }),
    ])
      .then(([listRes, statsRes]) => {
        setData(listRes);
        setBuckets(statsRes.buckets);
      })
      .catch((err: unknown) => {
        setError(apiErrorState(err).formMessage ?? "Failed to load request logs.");
      })
      .finally(() => setLoading(false));
  }, [page, pageSize, q, status, method, level]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!live) {
      esRef.current?.close();
      esRef.current = null;
      return;
    }
    const es = new EventSource("/api/admin/logs/stream", { withCredentials: true });
    esRef.current = es;
    es.onmessage = (ev) => {
      try {
        const entry = JSON.parse(ev.data) as RequestLogEntry;
        setLiveRows((prev) => [entry, ...prev].slice(0, 100));
      } catch {
        // ignore keepalive / parse errors
      }
    };
    es.onerror = () => {
      toast.error("Live log stream disconnected.");
      setLive(false);
    };
    return () => {
      es.close();
      esRef.current = null;
    };
  }, [live]);

  const openSettings = () => {
    setSettingsOpen(true);
    adminApi
      .getLogSettings()
      .then(setLogSettings)
      .catch(() => {});
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const saved = await adminApi.updateLogSettings(logSettings);
      setLogSettings(saved);
      setSettingsOpen(false);
      toast.success("Request log settings saved.");
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to save log settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTruncate = async (password: string) => {
    setTruncateBusy(true);
    setTruncateErr(null);
    try {
      const res = await adminApi.truncateLogs(password);
      toast.success(`Cleared ${res.removed.toLocaleString()} request log rows.`);
      setTruncateOpen(false);
      setLiveRows([]);
      load();
    } catch (err: unknown) {
      setTruncateErr(apiErrorState(err).formMessage ?? "Failed to truncate logs.");
    } finally {
      setTruncateBusy(false);
    }
  };

  const combinedRows = live ? [...liveRows, ...(data?.items ?? [])] : (data?.items ?? []);

  const columns: AdminColumn<RequestLogEntry>[] = [
    {
      id: "time",
      header: "Time",
      className: "font-mono text-[11px] text-secondary whitespace-nowrap tabular-nums",
      cell: (r) => new Date(r.occurredAt).toLocaleTimeString(),
    },
    {
      id: "method",
      header: "Method",
      className: "font-mono text-caption font-medium text-primary",
      cell: (r) => r.method,
    },
    {
      id: "status",
      header: "Status",
      cell: (r) => <Badge variant={statusVariant(r.status)}>{r.status}</Badge>,
    },
    {
      id: "path",
      header: "Path",
      cell: (r) => (
        <span className="block max-w-[340px] truncate font-mono text-caption text-primary">
          {r.path}
          {r.querySanitized ? `?${r.querySanitized}` : ""}
        </span>
      ),
    },
    {
      id: "dur",
      header: "Duration",
      className: "font-mono text-caption text-secondary tabular-nums whitespace-nowrap",
      cell: (r) => `${r.durationMs.toFixed(1)} ms`,
    },
    {
      id: "user",
      header: "User / IP",
      className: "font-mono text-[11px] text-secondary",
      cell: (r) => r.userId ?? r.clientIp ?? "—",
    },
  ];

  return (
    <div className="flex flex-col gap-16">
      <div className="grid grid-cols-1 gap-14 lg:grid-cols-2">
        <section className="flex flex-col gap-8 rounded-lg border border-line bg-field p-14">
          <div className="flex items-center justify-between">
            <h2 className="text-label-strong text-primary">Traffic by Status (24h)</h2>
            <span className="font-mono text-[11px] text-secondary tabular-nums">
              logs.sqlite3 · {formatBytes(data?.dbSizeBytes ?? 0)}
            </span>
          </div>
          <RequestsTimelineChart buckets={buckets} height={190} />
        </section>

        <section className="flex flex-col gap-8 rounded-lg border border-line bg-field p-14">
          <h2 className="text-label-strong text-primary">Latency Percentiles (24h)</h2>
          <LatencyTrendChart buckets={buckets} height={190} />
        </section>
      </div>

      <DataTableToolbar
        search={searchInput}
        searchPlaceholder="Search path, request ID, user, IP…"
        onSearchChange={setSearchInput}
        filters={[
          {
            id: "status",
            label: "Status",
            value: status,
            options: [
              { label: "2xx", value: "2xx" },
              { label: "3xx", value: "3xx" },
              { label: "4xx", value: "4xx" },
              { label: "5xx", value: "5xx" },
            ],
            onChange: (val) => updateSearch({ status: val || undefined, page: undefined }),
          },
          {
            id: "method",
            label: "Method",
            value: method,
            options: ["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => ({
              label: m,
              value: m,
            })),
            onChange: (val) => updateSearch({ method: val || undefined, page: undefined }),
          },
          {
            id: "level",
            label: "Level",
            value: level,
            options: [
              { label: "Info", value: "info" },
              { label: "Warn", value: "warn" },
              { label: "Error", value: "error" },
            ],
            onChange: (val) => updateSearch({ level: val || undefined, page: undefined }),
          },
        ]}
        hasActiveFilters={Boolean(q || status || method || level)}
        onResetFilters={() => {
          setSearchInput("");
          updateSearch({
            q: undefined,
            status: undefined,
            method: undefined,
            level: undefined,
            page: undefined,
          });
        }}
        onRefresh={load}
        refreshing={loading}
        actions={
          <div className="flex flex-wrap items-center gap-6">
            <Button
              size="sm"
              variant={live ? "default" : "outline"}
              onClick={() => setLive((v) => !v)}
            >
              <Radio className={live ? "size-13 animate-pulse" : "size-13"} />
              {live ? "Live (SSE)" : "Follow live"}
            </Button>
            <Button size="sm" variant="outline" onClick={openSettings}>
              <Settings2 className="size-13" />
              Settings
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                setTruncateErr(null);
                setTruncateOpen(true);
              }}
            >
              <Trash2 className="size-13" />
              Truncate
            </Button>
          </div>
        }
      />

      <AdminDataTable
        rows={combinedRows}
        columns={columns}
        getRowId={(r) => `${r.id ?? "live"}-${r.requestId}-${r.occurredAt}`}
        loading={loading}
        error={error}
        meta={data?.meta}
        onPageChange={(p) => updateSearch({ page: p > 1 ? p : undefined })}
        onPageSizeChange={(ps) =>
          updateSearch({ pageSize: ps !== 50 ? ps : undefined, page: undefined })
        }
        onRowClick={setSelected}
        emptyTitle="No request logs matched"
        emptyDescription="Health checks and static assets are intentionally excluded."
      />

      <DetailDrawer
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={selected ? `${selected.method} ${selected.path}` : "Request Details"}
        description={selected ? new Date(selected.occurredAt).toLocaleString() : ""}
      >
        {selected && (
          <div className="grid grid-cols-2 gap-10 rounded-lg border border-line bg-subtle/40 p-12 text-caption">
            <div>
              <span className="text-secondary">Status</span>
              <div className="mt-4">
                <Badge variant={statusVariant(selected.status)}>{selected.status}</Badge>
              </div>
            </div>
            <div>
              <span className="text-secondary">Duration</span>
              <div className="mt-4 font-mono text-primary tabular-nums">
                {selected.durationMs.toFixed(2)} ms
              </div>
            </div>
            <div className="col-span-2">
              <span className="text-secondary">Request ID</span>
              <div className="mt-4 select-all font-mono text-primary">{selected.requestId}</div>
            </div>
            <div className="col-span-2">
              <span className="text-secondary">Sanitized Query</span>
              <div className="mt-4 break-all font-mono text-primary">
                {selected.querySanitized || "—"}
              </div>
            </div>
            <div>
              <span className="text-secondary">User ID</span>
              <div className="mt-4 font-mono text-primary">{selected.userId ?? "—"}</div>
            </div>
            <div>
              <span className="text-secondary">Team ID</span>
              <div className="mt-4 font-mono text-primary">{selected.teamId ?? "—"}</div>
            </div>
            <div>
              <span className="text-secondary">Credential</span>
              <div className="mt-4 font-mono text-primary">{selected.credential ?? "—"}</div>
            </div>
            <div>
              <span className="text-secondary">Client IP (anonymized)</span>
              <div className="mt-4 font-mono text-primary">{selected.clientIp ?? "—"}</div>
            </div>
            <div className="col-span-2">
              <span className="text-secondary">User Agent</span>
              <div className="mt-4 break-words font-mono text-[11px] text-primary">
                {selected.userAgent ?? "—"}
              </div>
            </div>
          </div>
        )}
      </DetailDrawer>

      <DetailDrawer
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        title="Request Log Settings"
        description="Stored in platform_settings and applied immediately to logs.sqlite3."
      >
        <form onSubmit={handleSaveSettings} className="flex flex-col gap-14">
          <AdminField label="Retention days (1–90)" htmlFor="log-max-days">
            <Input
              id="log-max-days"
              type="number"
              min={1}
              max={90}
              value={logSettings.maxDays}
              onChange={(e) =>
                setLogSettings((prev) => ({
                  ...prev,
                  maxDays: Number(e.target.value) || 14,
                }))
              }
              className="h-34 px-10 tabular-nums"
            />
          </AdminField>
          <AdminField label="Minimum level" htmlFor="log-min-level">
            <AdminSelect
              id="log-min-level"
              value={logSettings.minLevel}
              onValueChange={(next) =>
                setLogSettings((prev) => ({
                  ...prev,
                  minLevel: next as LogSettings["minLevel"],
                }))
              }
              options={[
                { value: "info", label: "info (2xx/3xx/4xx/5xx)" },
                { value: "warn", label: "warn (4xx/5xx only)" },
                { value: "error", label: "error (5xx only)" },
              ]}
            />
          </AdminField>
          <div className="flex items-center justify-between gap-12 rounded-md border border-line bg-subtle/40 px-12 py-10">
            <span className="text-label text-primary">Record anonymized client IP</span>
            <Switch
              checked={logSettings.logIp}
              onCheckedChange={(checked) =>
                setLogSettings((prev) => ({ ...prev, logIp: checked }))
              }
              aria-label="Record anonymized client IP"
            />
          </div>
          <div className="flex items-center justify-between gap-12 rounded-md border border-line bg-subtle/40 px-12 py-10">
            <span className="text-label text-primary">Record actor user ID / team ID</span>
            <Switch
              checked={logSettings.logAuthId}
              onCheckedChange={(checked) =>
                setLogSettings((prev) => ({ ...prev, logAuthId: checked }))
              }
              aria-label="Record actor user ID / team ID"
            />
          </div>
          <div className="flex justify-end gap-8 pt-8">
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingSettings}>
              {savingSettings ? "Saving…" : "Save settings"}
            </Button>
          </div>
        </form>
      </DetailDrawer>

      <ReauthDialog
        open={truncateOpen}
        onOpenChange={setTruncateOpen}
        title="Truncate all request logs?"
        description="Permanently deletes all rows from logs.sqlite3 and vacuums the file. Audit events are unaffected."
        confirmLabel="Truncate logs"
        destructive
        busy={truncateBusy}
        error={truncateErr}
        onConfirm={handleTruncate}
      />
    </div>
  );
}
