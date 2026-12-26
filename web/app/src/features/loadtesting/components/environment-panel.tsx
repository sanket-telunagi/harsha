import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LockOpen,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
  UiSdkMenuLabel,
  UiSdkMenuSeparator,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import {
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
import { SECTION_BAR_CLASS } from "@/features/api-client/components/panel-chrome";
import { cn } from "@/lib/utils";
import type { EnvironmentView, EnvVariableInput } from "../api";
import { downloadTextFile } from "../lib/project-export";
import { errorMessage } from "./run-status";

interface Row {
  id: number;
  key: string;
  value: string;
  secret: boolean;
  hasValue: boolean;
  touched: boolean;
  reveal: boolean;
  loadingReveal?: boolean;
  loadingToggle?: boolean;
}

let nextRowId = 1;
const blankRow = (secret = false): Row => ({
  id: nextRowId++,
  key: "",
  value: "",
  secret,
  hasValue: false,
  touched: true,
  reveal: false,
});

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

function parseDotenv(text: string): Array<{ key: string; value: string; secret: boolean }> {
  const out: Array<{ key: string; value: string; secret: boolean }> = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line
      .slice(0, eq)
      .replace(/^export\s+/, "")
      .trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!KEY_PATTERN.test(key)) continue;
    const secret = /(SECRET|TOKEN|PASSWORD|PASS|API_?KEY|PRIVATE_?KEY|AUTH)/i.test(key);
    out.push({ key, value, secret });
  }
  return out;
}

export interface EnvironmentPanelProps {
  environments: EnvironmentView[];
  activeId: string | null;
  onSelect: (id: string | null) => void;
  onCreate: (name: string) => Promise<void>;
  onSave: (id: string, name: string, variables: EnvVariableInput[]) => Promise<void>;
  onRevealSecret?: (environmentId: string, key: string) => Promise<string>;
  onDelete: (env: EnvironmentView) => void;
}

/**
 * Minimal 1px-bordered Environment & Secrets editor matching API Client structure.
 *
 * - Compact left rail (`+`, Import `.env`, Export)
 * - Full-bleed 1px hairline KV grid with trailing blank row (type to add instantly)
 * - Fast 450ms debounced auto-save (`Saving…` / `Saved`)
 * - Full backend secret support: AEAD encryption at rest, audit-logged reveal via
 *   Eye icon, secure copy, and redacted/plain `.env` & JSON export.
 */
export function EnvironmentPanel({
  environments,
  activeId,
  onSelect,
  onCreate,
  onSave,
  onRevealSecret,
  onDelete,
}: EnvironmentPanelProps) {
  const active = environments.find((e) => e.id === activeId) ?? null;
  const [name, setName] = useState(active?.name ?? "");
  const [rows, setRows] = useState<Row[]>(() => toRows(active));
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const lastSavedKeyRef = useRef<string>("");
  const saveTimerRef = useRef<number | null>(null);
  const draftVersionRef = useRef<number>(0);

  // Sync rows when switching environment (never wipe in-flight local edits for same env).
  useEffect(() => {
    const nextRows = toRows(active);
    setName(active?.name ?? "");
    setRows(nextRows);
    setError(null);
    setSaveState("idle");
    setConfirmDelete(false);
    lastSavedKeyRef.current = active
      ? JSON.stringify({
          id: active.id,
          name: active.name,
          vars: active.variables.map((v) => ({
            k: v.key,
            v: v.secret ? null : v.value,
            s: v.secret,
          })),
        })
      : "";
  }, [active?.id]);

  // If server updated updatedAt externally (not from our own active typing/saving), refresh flags.
  const isSavingRef = useRef(false);
  useEffect(() => {
    if (!active || isSavingRef.current) return;
    setRows((prev) =>
      prev.map((row) => {
        const srv = active.variables.find((v) => v.key === row.key.trim());
        if (!srv || row.touched) return row;
        if (row.hasValue === srv.hasValue && row.secret === srv.secret) return row;
        return { ...row, hasValue: srv.hasValue, secret: srv.secret };
      }),
    );
  }, [active?.updatedAt]);

  const problems = useMemo(() => {
    const seen = new Set<string>();
    const out: Record<number, string> = {};
    for (const row of rows) {
      const key = row.key.trim();
      if (!key) continue;
      if (!KEY_PATTERN.test(key)) out[row.id] = "Letters, digits and _";
      else if (seen.has(key)) out[row.id] = "Duplicate name";
      seen.add(key);
    }
    return out;
  }, [rows]);

  const filledRows = useMemo(() => rows.filter((r) => r.key.trim().length > 0), [rows]);

  const serializedDraft = useMemo(() => {
    if (!active) return "";
    return JSON.stringify({
      id: active.id,
      name: name.trim(),
      vars: filledRows.map((r) => ({
        k: r.key.trim(),
        v: r.secret && !r.touched && r.hasValue ? null : r.value,
        s: r.secret,
      })),
    });
  }, [active, name, filledRows]);

  const commitSave = useCallback(async () => {
    if (!active || !name.trim() || Object.keys(problems).length > 0) return;
    if (serializedDraft === lastSavedKeyRef.current || isSavingRef.current) return;
    isSavingRef.current = true;
    setSaveState("saving");
    setError(null);
    const snapshot = serializedDraft;
    const versionAtStart = draftVersionRef.current;
    try {
      await onSave(
        active.id,
        name.trim(),
        filledRows.map((row) => ({
          key: row.key.trim(),
          secret: row.secret,
          value: row.secret && !row.touched && row.hasValue ? null : row.value,
        })),
      );
      lastSavedKeyRef.current = snapshot;
      // Only clear `touched` flags if the user has not edited/toggled anything while saving.
      if (draftVersionRef.current === versionAtStart) {
        setSaveState("saved");
        setRows((prev) =>
          prev.map((row) =>
            row.secret && row.key.trim()
              ? { ...row, hasValue: Boolean(row.value || row.hasValue), touched: false }
              : { ...row, touched: false },
          ),
        );
      } else {
        setSaveState("idle");
      }
    } catch (err) {
      setSaveState("error");
      setError(errorMessage(err, "Couldn't save environment."));
    } finally {
      isSavingRef.current = false;
    }
  }, [active, name, problems, serializedDraft, filledRows, onSave]);

  // Relaxed debounced auto-save so typing is never interrupted mid-word.
  useEffect(() => {
    if (!active || !name.trim() || Object.keys(problems).length > 0) return;
    if (serializedDraft === lastSavedKeyRef.current) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void commitSave();
    }, 1200);
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [active, name, problems, serializedDraft, commitSave]);

  useEffect(() => {
    if (saveState !== "saved") return;
    const t = window.setTimeout(() => setSaveState("idle"), 1400);
    return () => window.clearTimeout(t);
  }, [saveState]);

  const update = (id: number, patch: Partial<Row>) => {
    draftVersionRef.current += 1;
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const trailingIdRef = useRef<number>(nextRowId++);
  const updateTrailing = (patch: Partial<Row>) => {
    draftVersionRef.current += 1;
    const promotedId = trailingIdRef.current;
    trailingIdRef.current = nextRowId++;
    setRows((prev) => [...prev, { ...blankRow(false), ...patch, id: promotedId }]);
  };

  /**
   * Safely toggle a variable between plain text and encrypted secret without
   * ever wiping its value (fetches decrypted value from server first when
   * unmarking a stored secret that isn't currently loaded in memory).
   */
  const toggleSecret = async (row: Row) => {
    if (!active) return;

    // Plain → Secret: preserve current value in memory (just mask it).
    if (!row.secret) {
      update(row.id, {
        secret: true,
        hasValue: Boolean(row.value),
        touched: true,
        reveal: false,
      });
      return;
    }

    // Secret → Plain: if we already have the value in memory, unmark immediately.
    if (row.value || !row.hasValue || !onRevealSecret || !row.key.trim()) {
      update(row.id, {
        secret: false,
        hasValue: Boolean(row.value),
        touched: true,
        reveal: false,
      });
      return;
    }

    // Stored encrypted secret with empty local input: decrypt first so value is never lost.
    update(row.id, { loadingToggle: true });
    try {
      const decrypted = await onRevealSecret(active.id, row.key.trim());
      update(row.id, {
        secret: false,
        value: decrypted,
        hasValue: Boolean(decrypted),
        touched: true,
        reveal: false,
        loadingToggle: false,
      });
    } catch (err) {
      update(row.id, { loadingToggle: false });
      toast.error(
        "Couldn't unmark secret",
        errorMessage(err, "Failed to decrypt the stored value. It was left encrypted."),
      );
    }
  };

  const toggleReveal = async (row: Row) => {
    if (!active || !row.secret) return;
    if (row.reveal) {
      update(row.id, { reveal: false });
      return;
    }
    if (row.touched || !row.hasValue || !onRevealSecret) {
      update(row.id, { reveal: true });
      return;
    }
    update(row.id, { loadingReveal: true });
    try {
      const value = await onRevealSecret(active.id, row.key.trim());
      update(row.id, { value, reveal: true, loadingReveal: false });
    } catch (err) {
      update(row.id, { loadingReveal: false });
      toast.error("Couldn't reveal secret", errorMessage(err, "Access denied or unavailable."));
    }
  };

  const copyRowValue = async (row: Row) => {
    if (!active) return;
    let value = row.value;
    if (row.secret && row.hasValue && !row.touched && !row.reveal && onRevealSecret) {
      try {
        value = await onRevealSecret(active.id, row.key.trim());
      } catch (err) {
        toast.error("Couldn't copy secret", errorMessage(err, "Failed to decrypt secret."));
        return;
      }
    }
    await navigator.clipboard.writeText(value);
    setCopiedId(row.id);
    window.setTimeout(() => setCopiedId(null), 1200);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !active) return;
    try {
      const text = await file.text();
      let imported: Array<{ key: string; value: string; secret: boolean }> = [];
      if (file.name.toLowerCase().endsWith(".json")) {
        const parsed = JSON.parse(text) as {
          variables?: Array<{ key: string; value?: string; secret?: boolean }>;
          values?: Array<{ key: string; value?: string; type?: string }>;
        };
        if (Array.isArray(parsed.variables)) {
          imported = parsed.variables
            .filter((v) => v.key && KEY_PATTERN.test(v.key))
            .map((v) => ({ key: v.key, value: v.value ?? "", secret: Boolean(v.secret) }));
        } else if (Array.isArray(parsed.values)) {
          imported = parsed.values
            .filter((v) => v.key && KEY_PATTERN.test(v.key))
            .map((v) => ({ key: v.key, value: v.value ?? "", secret: v.type === "secret" }));
        }
      } else {
        imported = parseDotenv(text);
      }
      if (imported.length === 0) {
        toast.info("No valid variables found", file.name);
        return;
      }
      setRows((prev) => {
        const byKey = new Map(prev.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r]));
        for (const item of imported) {
          const existing = byKey.get(item.key);
          byKey.set(item.key, {
            id: existing?.id ?? nextRowId++,
            key: item.key,
            value: item.value,
            secret: item.secret,
            hasValue: Boolean(item.value),
            touched: true,
            reveal: false,
          });
        }
        return Array.from(byKey.values());
      });
      toast.success(`Imported ${imported.length} variable(s)`, file.name);
    } catch (err) {
      toast.error("Import failed", errorMessage(err, "Couldn't read file."));
    }
  };

  const exportEnv = (format: "dotenv" | "json", redactSecrets: boolean) => {
    if (!active) return;
    const list = filledRows.map((r) => ({
      key: r.key.trim(),
      secret: r.secret,
      value: r.secret && redactSecrets ? "" : r.value,
    }));
    const safeName = active.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "env";
    if (format === "dotenv") {
      const content = list.map((v) => `${v.key}=${v.value}`).join("\n") + "\n";
      downloadTextFile(`${safeName}.env`, content, "text/plain;charset=utf-8");
    } else {
      downloadTextFile(
        `${safeName}.environment.json`,
        JSON.stringify({ name: active.name, variables: list }, null, 2),
        "application/json;charset=utf-8",
      );
    }
    toast.success(
      `Exported ${active.name}`,
      redactSecrets ? "Secret values redacted." : "Included local/revealed secret values.",
    );
  };

  const displayRows = [
    ...rows,
    {
      id: trailingIdRef.current,
      key: "",
      value: "",
      secret: false,
      hasValue: false,
      touched: false,
      reveal: false,
    },
  ];

  return (
    <div className="flex h-full min-h-0 min-w-0 bg-canvas">
      <input
        ref={fileInputRef}
        type="file"
        accept=".env,.json,.txt"
        className="hidden"
        onChange={(e) => void handleImportFile(e)}
      />

      {/* Minimal Left Environment Rail (API Client structure) */}
      <aside className="flex w-160 shrink-0 flex-col border-r border-line bg-subtle/30">
        <div className="flex h-32 shrink-0 items-center justify-between border-b border-line px-10">
          <span className="text-[11px] font-semibold text-primary">Environments</span>
          <div className="flex items-center gap-2">
            {active && (
              <UiSdkTooltip delay={300}>
                <UiSdkTooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label="Import .env or JSON"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex size-22 cursor-pointer items-center justify-center rounded-control text-secondary hover:bg-canvas hover:text-primary"
                    >
                      <Upload className="size-12" />
                    </button>
                  }
                />
                <UiSdkTooltipContent side="bottom">Import .env / JSON</UiSdkTooltipContent>
              </UiSdkTooltip>
            )}
            <UiSdkTooltip delay={300}>
              <UiSdkTooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label="New environment"
                    onClick={() => {
                      setCreating(true);
                      setNewName("");
                    }}
                    className="flex size-22 cursor-pointer items-center justify-center rounded-control text-secondary hover:bg-canvas hover:text-primary"
                  >
                    <Plus className="size-13" />
                  </button>
                }
              />
              <UiSdkTooltipContent side="bottom">New environment</UiSdkTooltipContent>
            </UiSdkTooltip>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-6">
          {environments.map((env) => {
            const selected = env.id === activeId;
            return (
              <button
                key={env.id}
                type="button"
                onClick={() => onSelect(env.id)}
                className={cn(
                  "flex h-28 cursor-pointer items-center gap-6 rounded-control border px-8 text-left text-caption transition-colors",
                  selected
                    ? "border-line bg-canvas font-medium text-primary shadow-2xs"
                    : "border-transparent text-secondary hover:bg-canvas/60 hover:text-primary",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{env.name}</span>
                {env.variables.some((v) => v.secret) && (
                  <Lock className="size-10 shrink-0 text-amber-600/80 dark:text-amber-400/80" />
                )}
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-secondary/70">
                  {env.variables.length}
                </span>
              </button>
            );
          })}

          {creating && (
            <form
              className="pt-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newName.trim()) return;
                try {
                  await onCreate(newName.trim());
                  setCreating(false);
                  setNewName("");
                } catch (err) {
                  setError(errorMessage(err, "Couldn't create environment."));
                }
              }}
            >
              <input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onBlur={() => !newName.trim() && setCreating(false)}
                placeholder="Staging…"
                aria-label="New environment name"
                className="h-28 w-full rounded-control border border-line bg-canvas px-8 text-caption text-primary outline-none focus:border-line-focus"
              />
            </form>
          )}
        </div>
      </aside>

      {/* Main Minimal 1px-Bordered KV Editor */}
      {active ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* Compact Top Bar */}
          <div className={cn(SECTION_BAR_CLASS, "h-32 shrink-0 gap-8 px-10")}>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label="Environment name"
              className="h-22 min-w-80 max-w-200 rounded-control border border-transparent bg-transparent px-4 text-[12.5px] font-semibold text-primary outline-none hover:border-line focus:border-line-focus focus:bg-field"
            />
            <span className="hidden whitespace-nowrap font-mono text-[10.5px] text-secondary sm:inline">
              __ENV.KEY
            </span>

            <div className="ml-auto flex shrink-0 items-center gap-6">
              {saveState === "saving" && (
                <span className="inline-flex items-center gap-4 text-[11px] text-secondary">
                  <Loader2 className="size-11 animate-spin" /> Saving…
                </span>
              )}
              {saveState === "saved" && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400">Saved</span>
              )}
              {saveState === "error" && (
                <span className="text-[11px] text-destructive">Save failed</span>
              )}

              <button
                type="button"
                onClick={() => setRows((prev) => [...prev, blankRow(true)])}
                className="inline-flex h-22 cursor-pointer items-center gap-4 rounded-control border border-line bg-canvas px-7 text-[11px] font-medium text-primary hover:bg-subtle"
              >
                <Lock className="size-11 text-amber-600 dark:text-amber-400" />
                <span className="hidden md:inline">Add Secret</span>
              </button>

              <UiSdkMenu>
                <UiSdkMenuTrigger
                  aria-label="Export environment"
                  className="flex size-22 cursor-pointer items-center justify-center rounded-control border border-line bg-canvas text-secondary hover:bg-subtle hover:text-primary"
                >
                  <Download className="size-12" />
                </UiSdkMenuTrigger>
                <UiSdkMenuContent align="end" sideOffset={6} className="w-210 text-caption">
                  <UiSdkMenuLabel>Export (secrets redacted)</UiSdkMenuLabel>
                  <UiSdkMenuItem onSelect={() => exportEnv("dotenv", true)}>
                    DotEnv (.env)
                  </UiSdkMenuItem>
                  <UiSdkMenuItem onSelect={() => exportEnv("json", true)}>
                    Tester JSON (.json)
                  </UiSdkMenuItem>
                  <UiSdkMenuSeparator />
                  <UiSdkMenuLabel>Export (with visible values)</UiSdkMenuLabel>
                  <UiSdkMenuItem onSelect={() => exportEnv("dotenv", false)}>
                    DotEnv (.env)
                  </UiSdkMenuItem>
                  <UiSdkMenuItem onSelect={() => exportEnv("json", false)}>
                    Tester JSON (.json)
                  </UiSdkMenuItem>
                </UiSdkMenuContent>
              </UiSdkMenu>

              <button
                type="button"
                aria-label={confirmDelete ? "Confirm delete environment" : "Delete environment"}
                onClick={() => {
                  if (confirmDelete) onDelete(active);
                  else setConfirmDelete(true);
                }}
                onBlur={() => setConfirmDelete(false)}
                className={cn(
                  "inline-flex h-22 cursor-pointer items-center gap-4 rounded-control px-6 text-[11px] transition-colors",
                  confirmDelete
                    ? "bg-destructive text-destructive-foreground"
                    : "text-secondary hover:bg-subtle hover:text-destructive",
                )}
              >
                <Trash2 className="size-12" />
                {confirmDelete && <span>Delete?</span>}
              </button>
            </div>
          </div>

          {error && (
            <div className="border-b border-destructive/25 bg-destructive/10 px-10 py-4 text-[11.5px] text-destructive">
              {error}
            </div>
          )}

          {/* Minimal 1px-Bordered KV Grid (trailing blank row appends on typing) */}
          <div className="min-h-0 flex-1 overflow-auto">
            <div className="grid min-w-[360px] grid-cols-[minmax(120px,1fr)_minmax(140px,1.5fr)_30px_30px_30px] border-b border-line bg-subtle/40 text-[11px] font-medium text-secondary">
              <div className="border-r border-line px-10 py-6">Key</div>
              <div className="border-r border-line px-10 py-6">Value</div>
              <div className="border-r border-line" title="Encrypt as secret" />
              <div className="border-r border-line" title="Copy value" />
              <div title="Remove" />
            </div>

            {displayRows.map((row) => {
              const isTrailing = row.id === trailingIdRef.current;
              const problem = !isTrailing ? problems[row.id] : undefined;
              const isMasked = row.secret && !row.reveal;
              const storedPlaceholder =
                row.secret && row.hasValue && !row.touched
                  ? "•••••••• stored (click eye to reveal)"
                  : row.secret
                    ? "Secret value"
                    : "Value";

              return (
                <div
                  key={row.id}
                  className={cn(
                    "grid min-w-[360px] grid-cols-[minmax(120px,1fr)_minmax(140px,1.5fr)_30px_30px_30px] border-b border-line",
                    isTrailing ? "bg-subtle/15" : "hover:bg-subtle/25",
                  )}
                >
                  <div className="border-r border-line">
                    <input
                      value={row.key}
                      onChange={(e) =>
                        isTrailing
                          ? updateTrailing({ key: e.target.value })
                          : update(row.id, { key: e.target.value })
                      }
                      placeholder={isTrailing ? "Add variable…" : "KEY"}
                      aria-label={isTrailing ? "New variable name" : "Variable name"}
                      aria-invalid={Boolean(problem)}
                      title={problem}
                      spellCheck={false}
                      className={cn(
                        "h-30 w-full bg-transparent px-10 font-mono text-[12px] text-primary outline-none placeholder:font-sans placeholder:text-secondary/60 focus:bg-field",
                        problem && "text-destructive",
                      )}
                    />
                  </div>

                  <div className="relative border-r border-line">
                    <input
                      type={isMasked ? "password" : "text"}
                      value={row.value}
                      onChange={(e) =>
                        isTrailing
                          ? updateTrailing({ value: e.target.value })
                          : update(row.id, { value: e.target.value, touched: true })
                      }
                      placeholder={isTrailing ? "Value" : storedPlaceholder}
                      aria-label={`Value for ${row.key || "new variable"}`}
                      spellCheck={false}
                      autoComplete="off"
                      className={cn(
                        "h-30 w-full bg-transparent px-10 font-mono text-[12px] text-primary outline-none placeholder:font-sans placeholder:text-secondary/60 focus:bg-field",
                        row.secret && "pr-28",
                      )}
                    />
                    {!isTrailing && row.secret && (row.hasValue || row.value) && (
                      <button
                        type="button"
                        onClick={() => void toggleReveal(row)}
                        aria-label={row.reveal ? "Hide secret" : "Reveal secret"}
                        title={row.reveal ? "Hide secret" : "Reveal encrypted secret"}
                        className="absolute right-4 top-1/2 flex size-22 -translate-y-1/2 cursor-pointer items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary"
                      >
                        {row.loadingReveal ? (
                          <Loader2 className="size-11 animate-spin" />
                        ) : row.reveal ? (
                          <EyeOff className="size-12" />
                        ) : (
                          <Eye className="size-12" />
                        )}
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isTrailing || row.loadingToggle}
                    aria-label={row.secret ? "Make plain variable" : "Encrypt as secret"}
                    title={
                      row.secret
                        ? "Encrypted secret (click to make plain)"
                        : "Mark as encrypted secret"
                    }
                    onClick={() => void toggleSecret(row)}
                    className={cn(
                      "flex h-30 cursor-pointer items-center justify-center border-r border-line transition-colors disabled:cursor-default disabled:opacity-25",
                      row.secret
                        ? "text-amber-600 hover:bg-subtle dark:text-amber-400"
                        : "text-secondary/60 hover:bg-subtle hover:text-primary",
                    )}
                  >
                    {row.loadingToggle ? (
                      <Loader2 className="size-11 animate-spin" />
                    ) : row.secret ? (
                      <Lock className="size-12" />
                    ) : (
                      <LockOpen className="size-12" />
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={isTrailing || (!row.value && !row.hasValue)}
                    aria-label="Copy value"
                    title="Copy value"
                    onClick={() => void copyRowValue(row)}
                    className="flex h-30 cursor-pointer items-center justify-center border-r border-line text-secondary/70 transition-colors hover:bg-subtle hover:text-primary disabled:cursor-default disabled:opacity-25"
                  >
                    {copiedId === row.id ? (
                      <Check className="size-12 text-emerald-500" />
                    ) : (
                      <Copy className="size-12" />
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={isTrailing}
                    aria-label={`Remove ${row.key || "variable"}`}
                    onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                    className="flex h-30 cursor-pointer items-center justify-center text-secondary/60 transition-colors hover:bg-subtle hover:text-destructive disabled:cursor-default disabled:opacity-20"
                  >
                    <Trash2 className="size-12" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center p-24 text-caption text-secondary">
          Create an environment to manage variables and encrypted secrets.
        </div>
      )}
    </div>
  );
}
