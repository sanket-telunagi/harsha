import { Eye, EyeOff, KeyRound, Lock, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
import { SECTION_BAR_CLASS } from "@/features/api-client/components/panel-chrome";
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
    <div className="flex h-full min-h-0 min-w-0 bg-canvas">
      {/* Environment List Column (1px right border) */}
      <div className="flex w-170 shrink-0 flex-col border-r border-line bg-subtle/20">
        <div className="flex h-28 shrink-0 items-center justify-between border-b border-line px-10">
          <span className="text-eyebrow uppercase tracking-wider text-secondary">Environments</span>
          <span className="font-mono text-[10px] text-secondary">{environments.length}</span>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-6">
          {environments.map((env) => (
            <button
              key={env.id}
              type="button"
              onClick={() => onSelect(env.id)}
              className={cn(
                "flex items-center gap-6 rounded-control border px-8 py-5 text-left text-label transition-colors cursor-pointer",
                env.id === activeId
                  ? "border-line bg-canvas text-primary font-medium shadow-2xs"
                  : "border-transparent text-secondary hover:bg-subtle hover:text-primary",
              )}
            >
              <span
                className={cn(
                  "size-6 shrink-0 rounded-full",
                  env.id === activeId ? "bg-emerald-500" : "bg-line",
                )}
              />
              <span className="min-w-0 flex-1 truncate">{env.name}</span>
              {env.variables.some((v) => v.secret) && (
                <Lock className="size-11 shrink-0 text-secondary" />
              )}
            </button>
          ))}
          {adding ? (
            <form
              className="flex flex-col gap-4 pt-4"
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
                className="h-26 border-line text-caption"
              />
            </form>
          ) : (
            <Button
              variant="outline"
              size="xs"
              className="mt-4 justify-start border-line"
              onClick={() => setAdding(true)}
            >
              <Plus className="size-12" /> New environment
            </Button>
          )}
        </div>
      </div>

      {/* Variables Table Pane */}
      {active ? (
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className={cn(SECTION_BAR_CLASS, "h-34 px-12")}>
            <div className="flex min-w-0 items-center gap-8">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-24 w-180 border-line text-caption font-medium"
                aria-label="Environment name"
              />
              <Badge variant="secondary" className="hidden font-mono text-[10px] sm:inline-flex">
                {rows.length} vars
              </Badge>
              <span className="hidden text-caption text-secondary lg:inline">
                Read as{" "}
                <code className="rounded border border-line bg-subtle px-4 font-mono">
                  __ENV.NAME
                </code>
              </span>
            </div>

            <div className="ml-auto flex shrink-0 items-center gap-6">
              {error && <span className="text-caption text-destructive">{error}</span>}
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
              <UiSdkTooltip delay={300}>
                <UiSdkTooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Delete environment"
                      onClick={() => onDelete(active)}
                      className="text-secondary hover:text-destructive"
                    >
                      <Trash2 className="size-13" />
                    </Button>
                  }
                />
                <UiSdkTooltipContent side="bottom">Delete environment</UiSdkTooltipContent>
              </UiSdkTooltip>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <Table className="table-fixed border-collapse">
              <TableHeader className="sticky top-0 z-10 bg-subtle/60 backdrop-blur-xs">
                <TableRow className="border-b border-line hover:bg-transparent">
                  <TableHead className="h-28 w-[34%] border-r border-line px-10 py-0 text-[11px] font-semibold">
                    Name
                  </TableHead>
                  <TableHead className="h-28 border-r border-line px-10 py-0 text-[11px] font-semibold">
                    Value
                  </TableHead>
                  <TableHead className="h-28 w-76 border-r border-line px-10 py-0 text-[11px] font-semibold">
                    Secret
                  </TableHead>
                  <TableHead className="h-28 w-38 px-0 py-0" />
                </TableRow>
              </TableHeader>
              <TableBody className="[&_tr:last-child]:border-b">
                {rows.length === 0 ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell
                      colSpan={4}
                      className="py-20 text-center text-caption text-secondary"
                    >
                      No variables yet. Add a variable or encrypted secret below.
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => (
                    <TableRow key={row.id} className="h-30 border-b border-line hover:bg-subtle/30">
                      <TableCell className="border-r border-line p-0">
                        <Input
                          value={row.key}
                          onChange={(e) => update(row.id, { key: e.target.value })}
                          placeholder="BASE_URL"
                          spellCheck={false}
                          aria-invalid={Boolean(problems[row.id])}
                          title={problems[row.id]}
                          className="h-30 rounded-none border-0 bg-transparent px-10 font-mono text-caption shadow-none focus-visible:ring-1 focus-visible:ring-inset"
                        />
                      </TableCell>
                      <TableCell className="border-r border-line p-0">
                        <div className="relative">
                          <Input
                            type={row.secret && !row.reveal ? "password" : "text"}
                            value={row.value}
                            onChange={(e) =>
                              update(row.id, { value: e.target.value, touched: true })
                            }
                            placeholder={
                              row.secret && row.hasValue && !row.touched
                                ? "•••••••• stored — type to replace"
                                : "value"
                            }
                            spellCheck={false}
                            autoComplete="off"
                            className="h-30 rounded-none border-0 bg-transparent px-10 pr-28 font-mono text-caption shadow-none focus-visible:ring-1 focus-visible:ring-inset"
                          />
                          {row.secret && row.touched && (
                            <button
                              type="button"
                              onClick={() => update(row.id, { reveal: !row.reveal })}
                              className="absolute right-8 top-1/2 -translate-y-1/2 text-secondary hover:text-primary cursor-pointer"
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
                      </TableCell>
                      <TableCell className="border-r border-line px-10 py-0">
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
                      </TableCell>
                      <TableCell className="px-4 py-0 text-center">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Remove variable"
                          onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                          className="text-secondary hover:text-destructive"
                        >
                          <Trash2 className="size-12" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>

            <div className="flex gap-6 border-b border-line bg-subtle/15 px-10 py-8">
              <Button
                variant="outline"
                size="xs"
                className="border-line"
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
                className="border-line"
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
        <div className="flex flex-1 flex-col items-center justify-center gap-8 p-20 text-center">
          <span className="flex size-36 items-center justify-center rounded-xl border border-line bg-subtle/50">
            <KeyRound className="size-16 text-secondary" />
          </span>
          <span className="text-label font-medium text-primary">No environment selected</span>
          <span className="max-w-320 text-caption text-secondary">
            Environments hold variables like BASE_URL and encrypted secrets. They are passed to k6
            on the runner, never written into scripts.
          </span>
        </div>
      )}
    </div>
  );
}
