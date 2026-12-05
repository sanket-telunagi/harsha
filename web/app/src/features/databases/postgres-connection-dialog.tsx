import { CircleCheck, CircleX, LoaderCircle, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, get, post, put } from "@/api/client";
import {
  Action,
  Checkbox,
  DialogShell,
  ErrorLine,
  Field,
  Select,
  TextInput,
} from "@/features/tunnels/controls";
import {
  type ConnectionTestResult,
  connectionsApi,
  type PostgresConfig,
  type RouteTargetOption,
  type WorkbookConnection,
} from "./api";
import { PostgresIcon } from "./postgres-icon";

export interface PostgresConnectionDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (conn: WorkbookConnection) => void;
  connection?: WorkbookConnection | null;
}

interface FormState {
  name: string;
  host: string;
  port: string;
  database: string;
  username: string;
  password: string;
  sslMode: "disable" | "prefer" | "require";
  readonly: boolean;
  timeoutSeconds: string;
  targetId: string;
}

const SSL_OPTIONS: { value: "prefer" | "require" | "disable"; label: string }[] = [
  { value: "prefer", label: "Prefer (verify SSL if supported)" },
  { value: "require", label: "Require (mandatory SSL encryption)" },
  { value: "disable", label: "Disable (unencrypted TCP)" },
];

export function PostgresConnectionDialog({
  isOpen,
  onOpenChange,
  onSaved,
  connection,
}: PostgresConnectionDialogProps) {
  const isEditing = Boolean(connection);
  const [form, setForm] = useState<FormState>({
    name: "",
    host: "localhost",
    port: "5432",
    database: "postgres",
    username: "postgres",
    password: "",
    sslMode: "prefer",
    readonly: false,
    timeoutSeconds: "30",
    targetId: "",
  });

  const [targets, setTargets] = useState<RouteTargetOption[]>([]);
  const [useTunnel, setUseTunnel] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs?: number | null;
    message?: string | null;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load tunnel route targets on mount
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void get<{ targets: RouteTargetOption[] }>("/api/workbook/connections/route-targets")
      .then((res) => {
        if (!cancelled && Array.isArray(res?.targets)) {
          setTargets(res.targets);
        }
      })
      .catch(() => {
        // Non-fatal if tunnel targets cannot be fetched
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Reset or initialize form
  useEffect(() => {
    if (!isOpen) return;
    setTestResult(null);
    setError(null);

    if (connection?.postgres) {
      const pg = connection.postgres;
      setForm({
        name: connection.name,
        host: pg.host || "localhost",
        port: String(pg.port || 5432),
        database: pg.database || "postgres",
        username: pg.username || "postgres",
        password: "",
        sslMode: pg.sslMode || "prefer",
        readonly: Boolean(pg.readonly),
        timeoutSeconds: String(pg.timeoutSeconds || 30),
        targetId: pg.targetId || "",
      });
      setUseTunnel(Boolean(pg.targetId));
    } else {
      setForm({
        name: "",
        host: "localhost",
        port: "5432",
        database: "postgres",
        username: "postgres",
        password: "",
        sslMode: "prefer",
        readonly: false,
        timeoutSeconds: "30",
        targetId: "",
      });
      setUseTunnel(false);
    }
  }, [isOpen, connection]);

  if (!isOpen) return null;

  function buildPgConfig(): PostgresConfig {
    return {
      host: useTunnel ? "" : form.host.trim(),
      port: Number.parseInt(form.port, 10) || 5432,
      database: form.database.trim() || "postgres",
      username: form.username.trim(),
      sslMode: form.sslMode,
      readonly: form.readonly,
      timeoutSeconds: Math.max(1, Number.parseInt(form.timeoutSeconds, 10) || 30),
      targetId: useTunnel && form.targetId ? form.targetId : null,
    };
  }

  async function handleTest() {
    if (!form.username.trim()) {
      setError("Please specify a database username.");
      return;
    }
    if (!useTunnel && !form.host.trim()) {
      setError("Please specify a database host or IP address.");
      return;
    }
    setError(null);
    setTesting(true);
    setTestResult(null);

    try {
      const pgConfig = buildPgConfig();
      const payload = {
        engine: "postgres",
        postgres: pgConfig,
        password: form.password || undefined,
        connectionId: connection?.id,
      };
      const res = await post<ConnectionTestResult>("/api/workbook/connections/test", payload);
      setTestResult({
        ok: res.ok,
        latencyMs: res.latencyMs ?? res.services?.[0]?.routes?.[0]?.latencyMs ?? null,
        message: res.message ?? res.services?.[0]?.routes?.[0]?.message ?? null,
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Connection test failed.";
      setTestResult({
        ok: false,
        message: msg,
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const name = form.name.trim();
    if (!name) {
      setError("Please give this connection a descriptive name.");
      return;
    }
    if (!form.username.trim()) {
      setError("Please specify a database username.");
      return;
    }
    if (!useTunnel && !form.host.trim()) {
      setError("Please specify a database host or IP address.");
      return;
    }
    if (!isEditing && !form.password) {
      setError("Password is required for new database connections.");
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      const pgConfig = buildPgConfig();
      let saved: WorkbookConnection;

      if (isEditing && connection) {
        const payload: Record<string, unknown> = {
          name,
          engine: "postgres",
          postgres: pgConfig,
        };
        if (form.password) {
          payload.password = form.password;
        }
        const res = await put<{ connection: WorkbookConnection }>(
          connectionsApi.item(connection.id),
          payload,
        );
        saved = res.connection;
      } else {
        const payload = {
          name,
          engine: "postgres",
          postgres: pgConfig,
          password: form.password,
        };
        const res = await post<{ connection: WorkbookConnection }>(connectionsApi.base, payload);
        saved = res.connection;
      }

      onSaved(saved);
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save connection.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const targetOptions = [
    { value: "", label: "-- Choose tunnel target --" },
    ...targets.map((t) => ({
      value: t.id,
      label: `${t.name} (${t.targetHost}:${t.targetPort}) [${t.environment}]`,
    })),
  ];

  return (
    <DialogShell
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={
        isEditing
          ? `Edit PostgreSQL Connection: ${connection?.name}`
          : "Connect PostgreSQL Database"
      }
      description="Connect to your PostgreSQL server or AWS RDS, GCP Cloud SQL, Supabase, Neon cluster directly or via an encrypted Tester tunnel."
      width="max-w-560"
    >
      <form onSubmit={handleSubmit} className="space-y-16">
        <div className="flex items-center gap-10 rounded-panel border border-line bg-subtle/40 p-10">
          <PostgresIcon className="size-32 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-semibold text-primary">
              PostgreSQL Dialect & Introspection
            </div>
            <div className="text-[11px] text-secondary">
              Enables native PL/pgSQL keyword highlighting, table autocompletion, schema browsing,
              and query execution.
            </div>
          </div>
        </div>

        {error && <ErrorLine>{error}</ErrorLine>}

        <div className="space-y-12">
          <Field label="Connection Name" hint="Shown in the workbook database explorer">
            <TextInput
              value={form.name}
              onChange={(val) => setForm((f) => ({ ...f, name: val }))}
              placeholder="e.g. production-analytics or customer-pg"
              autoFocus
            />
          </Field>

          {targets.length > 0 && (
            <div className="py-2">
              <Checkbox checked={useTunnel} onChange={setUseTunnel}>
                Route via Tester Encrypted Tunnel
              </Checkbox>
            </div>
          )}

          {useTunnel ? (
            <Field label="Tunnel Target" hint="Select the secure tunnel proxy target endpoint">
              <Select
                value={form.targetId}
                onChange={(val) => setForm((f) => ({ ...f, targetId: val }))}
                options={targetOptions}
              />
            </Field>
          ) : (
            <div className="grid grid-cols-3 gap-10">
              <div className="col-span-2">
                <Field label="Host / IP Address">
                  <TextInput
                    value={form.host}
                    onChange={(val) => setForm((f) => ({ ...f, host: val }))}
                    placeholder="localhost or db.example.com"
                  />
                </Field>
              </div>
              <div>
                <Field label="Port">
                  <TextInput
                    type="number"
                    value={form.port}
                    onChange={(val) => setForm((f) => ({ ...f, port: val }))}
                    placeholder="5432"
                  />
                </Field>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-10">
            <Field label="Database Name">
              <TextInput
                value={form.database}
                onChange={(val) => setForm((f) => ({ ...f, database: val }))}
                placeholder="postgres"
              />
            </Field>
            <Field label="Username">
              <TextInput
                value={form.username}
                onChange={(val) => setForm((f) => ({ ...f, username: val }))}
                placeholder="postgres"
              />
            </Field>
          </div>

          <Field
            label="Password"
            hint={
              isEditing
                ? "Leave blank to keep existing encrypted password"
                : "Password is encrypted at rest"
            }
          >
            <TextInput
              type="password"
              value={form.password}
              onChange={(val) => setForm((f) => ({ ...f, password: val }))}
              placeholder={isEditing ? "••••••••••••" : "Enter password"}
              autoComplete="new-password"
            />
          </Field>

          <div className="grid grid-cols-2 gap-10">
            <Field label="SSL Mode">
              <Select
                value={form.sslMode}
                onChange={(val) =>
                  setForm((f) => ({
                    ...f,
                    sslMode: val as "prefer" | "require" | "disable",
                  }))
                }
                options={SSL_OPTIONS}
              />
            </Field>
            <Field label="Timeout (seconds)">
              <TextInput
                type="number"
                min={1}
                max={300}
                value={form.timeoutSeconds}
                onChange={(val) => setForm((f) => ({ ...f, timeoutSeconds: val }))}
              />
            </Field>
          </div>

          <div className="pt-4">
            <Checkbox
              checked={form.readonly}
              onChange={(val) => setForm((f) => ({ ...f, readonly: val }))}
            >
              Read-only mode (executes statements inside read-only transactions)
            </Checkbox>
          </div>
        </div>

        {/* Test Result feedback */}
        {testResult && (
          <div
            className={`flex items-start gap-8 rounded-panel border p-8 text-[11px] ${
              testResult.ok
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400"
            }`}
          >
            {testResult.ok ? (
              <CircleCheck className="size-16 shrink-0 text-emerald-500" />
            ) : (
              <CircleX className="size-16 shrink-0 text-red-500" />
            )}
            <div className="min-w-0 flex-1">
              <div className="font-semibold">
                {testResult.ok ? "Connected successfully" : "Connection failed"}
                {testResult.latencyMs != null && ` (${testResult.latencyMs} ms)`}
              </div>
              {testResult.message && <div className="mt-2 opacity-90">{testResult.message}</div>}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-line pt-14">
          <button
            type="button"
            disabled={testing || submitting}
            onClick={() => void handleTest()}
            className="inline-flex items-center gap-6 rounded-control border border-line px-10 py-6 text-[11px] font-medium text-primary hover:bg-subtle disabled:opacity-50"
          >
            {testing ? (
              <LoaderCircle className="size-12 animate-spin text-secondary" />
            ) : (
              <Zap className="size-12 text-blue-500" />
            )}
            <span>Test Connection</span>
          </button>

          <div className="flex items-center gap-8">
            <Action tone="ghost" onPress={() => onOpenChange(false)} disabled={submitting}>
              Cancel
            </Action>
            <Action tone="primary" type="submit" disabled={submitting}>
              {submitting ? (
                <span className="flex items-center gap-6">
                  <LoaderCircle className="size-12 animate-spin" />
                  Saving…
                </span>
              ) : isEditing ? (
                "Save Changes"
              ) : (
                "Create Connection"
              )}
            </Action>
          </div>
        </div>
      </form>
    </DialogShell>
  );
}
