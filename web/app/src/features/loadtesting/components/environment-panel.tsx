import { Eye, EyeOff, KeyRound, Lock, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { EnvironmentView, EnvVariableInput } from "../api";
import { errorMessage } from "./run-status";

interface Row {
  id: number;
  key: string;
  value: string;
  secret: boolean;
  hasValue: boolean;
  touched: boolean;
  reveal: boolean;
}

let nextRowId = 1;
const toRows = (env: EnvironmentView | null): Row[] =>
  (env?.variables ?? []).map((v) => ({
    id: nextRowId++,
    key: v.key,
    value: v.value,
    secret: v.secret,
    hasValue: v.hasValue,
    touched: false,
    reveal: false,
  }));

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

export interface EnvironmentPanelProps {
  environments: EnvironmentView[];
  activeId: string | null;
  onSelect: (id: string | null) => void;
  onCreate: (name: string) => Promise<void>;
  onSave: (id: string, name: string, variables: EnvVariableInput[]) => Promise<void>;
  onDelete: (env: EnvironmentView) => void;
}

export function EnvironmentPanel({
  environments,
  activeId,
  onSelect,
  onCreate,
  onSave,
  onDelete,
}: EnvironmentPanelProps) {
  const active = environments.find((e) => e.id === activeId) ?? null;
  const [name, setName] = useState(active?.name ?? "");
  const [rows, setRows] = useState<Row[]>(() => toRows(active));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the draft when the saved environment changes
  useEffect(() => {
    setName(active?.name ?? "");
    setRows(toRows(active));
    setError(null);
  }, [active?.id, active?.updatedAt]);

  const dirty = useMemo(() => {
    if (!active) return false;
    if (name.trim() !== active.name) return true;
    if (rows.length !== active.variables.length) return true;
    return rows.some((row, i) => {
      const saved = active.variables[i];
      return (
        !saved ||
        row.touched ||
        saved.key !== row.key ||
        saved.secret !== row.secret ||
        (!row.secret && saved.value !== row.value)
      );
    });
  }, [active, name, rows]);

  const problems = useMemo(() => {
    const seen = new Set<string>();
    const out: Record<number, string> = {};
    for (const row of rows) {
      const key = row.key.trim();
      if (!key) out[row.id] = "Name required";
      else if (!KEY_PATTERN.test(key)) out[row.id] = "Letters, digits and _";
      else if (seen.has(key)) out[row.id] = "Duplicate";
      seen.add(key);
    }
    return out;
  }, [rows]);

  const update = (id: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  const save = async () => {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(
        active.id,
        name.trim(),
        rows.map((row) => ({
          key: row.key.trim(),
          secret: row.secret,
          value: row.secret && !row.touched && row.hasValue ? null : row.value,
        })),
      );
    } catch (err) {
      setError(errorMessage(err, "Couldn't save the environment."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-180 shrink-0 flex-col gap-2 border-r border-line p-6">
        {environments.map((env) => (
          <button
            key={env.id}
            type="button"
            onClick={() => onSelect(env.id)}
            className={cn(
              "flex items-center gap-6 rounded-control px-8 py-5 text-left text-label",
              env.id === activeId
                ? "bg-subtle text-primary"
                : "text-secondary hover:bg-subtle hover:text-primary",
            )}
          >
            <span
              className={cn(
                "size-6 shrink-0 rounded-full",
                env.id === activeId ? "bg-[#16a34a]" : "bg-line",
              )}
            />
            <span className="min-w-0 flex-1 truncate">{env.name}</span>
            {env.variables.some((v) => v.secret) && <Lock className="size-11 shrink-0" />}
          </button>
        ))}
        {adding ? (
          <form
            className="flex flex-col gap-4 px-2 pt-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!newName.trim()) return;
              try {
                await onCreate(newName.trim());
                setAdding(false);
                setNewName("");
              } catch (err) {
                setError(errorMessage(err, "Couldn't create the environment."));
              }
            }}
          >
            <Input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onBlur={() => !newName.trim() && setAdding(false)}
              placeholder="Staging"
              className="h-26 text-caption"
            />
          </form>
        ) : (
          <Button
            variant="ghost"
            size="xs"
            className="justify-start"
            onClick={() => setAdding(true)}
          >
            <Plus className="size-12" /> New environment
          </Button>
        )}
      </div>

      {active ? (
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-8 border-b border-line px-10 py-6">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-26 w-200 text-label"
              aria-label="Environment name"
            />
            <span className="hidden text-caption text-secondary md:inline">
              Read in scripts as <code className="font-mono">__ENV.NAME</code>. Secrets are
              encrypted and never shown again.
            </span>
            <div className="ml-auto flex items-center gap-6">
              {error && <span className="text-caption text-error">{error}</span>}
              {dirty && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setName(active.name);
                    setRows(toRows(active));
                  }}
                >
                  Discard
                </Button>
              )}
              <Button
                size="xs"
                disabled={!dirty || busy || Object.keys(problems).length > 0 || !name.trim()}
                onClick={save}
              >
                {busy ? "Saving…" : "Save"}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="Delete environment"
                aria-label="Delete environment"
                onClick={() => onDelete(active)}
              >
                <Trash2 className="size-13" />
              </Button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <table className="w-full table-fixed text-label">
              <thead>
                <tr className="text-left text-eyebrow uppercase tracking-wider text-secondary">
                  <th className="w-[32%] px-10 py-6 font-semibold">Name</th>
                  <th className="px-10 py-6 font-semibold">Value</th>
                  <th className="w-80 px-10 py-6 font-semibold">Secret</th>
                  <th className="w-40" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-line/70">
                    <td className="px-6 py-3">
                      <Input
                        value={row.key}
                        onChange={(e) => update(row.id, { key: e.target.value })}
                        placeholder="BASE_URL"
                        spellCheck={false}
                        aria-invalid={Boolean(problems[row.id])}
                        title={problems[row.id]}
                        className="h-26 border-transparent bg-transparent font-mono text-caption hover:border-line"
                      />
                    </td>
                    <td className="px-6 py-3">
                      <div className="relative">
                        <Input
                          type={row.secret && !row.reveal ? "password" : "text"}
                          value={row.value}
                          onChange={(e) => update(row.id, { value: e.target.value, touched: true })}
                          placeholder={
                            row.secret && row.hasValue && !row.touched
                              ? "•••••••• stored — type to replace"
                              : "value"
                          }
                          spellCheck={false}
                          autoComplete="off"
                          className="h-26 border-transparent bg-transparent pr-28 font-mono text-caption hover:border-line"
                        />
                        {row.secret && row.touched && (
                          <button
                            type="button"
                            onClick={() => update(row.id, { reveal: !row.reveal })}
                            className="absolute right-6 top-1/2 -translate-y-1/2 text-secondary hover:text-primary"
                            aria-label={row.reveal ? "Hide value" : "Show value"}
                          >
                            {row.reveal ? (
                              <EyeOff className="size-12" />
                            ) : (
                              <Eye className="size-12" />
                            )}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-10 py-3">
                      <Switch
                        checked={row.secret}
                        onCheckedChange={(secret) =>
                          update(
                            row.id,
                            secret
                              ? { secret }
                              : {
                                  secret,
                                  value: row.touched ? row.value : "",
                                  hasValue: false,
                                  touched: true,
                                },
                          )
                        }
                        aria-label={`Treat ${row.key || "variable"} as secret`}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Remove variable"
                        onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                      >
                        <Trash2 className="size-12" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex gap-6 px-10 py-8">
              <Button
                variant="outline"
                size="xs"
                onClick={() =>
                  setRows((prev) => [
                    ...prev,
                    {
                      id: nextRowId++,
                      key: "",
                      value: "",
                      secret: false,
                      hasValue: false,
                      touched: true,
                      reveal: false,
                    },
                  ])
                }
              >
                <Plus className="size-12" /> Variable
              </Button>
              <Button
                variant="outline"
                size="xs"
                onClick={() =>
                  setRows((prev) => [
                    ...prev,
                    {
                      id: nextRowId++,
                      key: "",
                      value: "",
                      secret: true,
                      hasValue: false,
                      touched: true,
                      reveal: false,
                    },
                  ])
                }
              >
                <KeyRound className="size-12" /> Secret
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-6 p-16 text-center">
          <KeyRound className="size-18 text-secondary" />
          <span className="text-label text-primary">No environment selected</span>
          <span className="max-w-320 text-caption text-secondary">
            Environments hold variables like BASE_URL and secrets like API tokens. They're passed to
            k6 on the runner, never written into scripts.
          </span>
        </div>
      )}
    </div>
  );
}
