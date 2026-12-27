import { AlertTriangle, Check, ChevronsUpDown, Plus, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  DEFAULT_EXTRACT_CONFIG,
  type ExtractCaps,
  type ExtractConfig,
  type ExtractRule,
  type ExtractSource,
  type OutputConfig,
  type OutputFormat,
  type SampleMode,
  type TransformOp,
  type ValidateOp,
  validateExtractConfig,
} from "../api";

export interface ExtractPanelProps {
  projectId: string | null;
  config: ExtractConfig;
  onSave: (config: ExtractConfig) => Promise<void>;
  onClose?: () => void;
}

const SOURCES: ExtractSource[] = ["json", "header", "cookie", "status", "timing", "regex"];
const VALIDATORS: ValidateOp[] = [
  "none",
  "required",
  "equals",
  "contains",
  "regex",
  "min",
  "max",
  "in_set",
  "type",
];
const TRANSFORMS: TransformOp[] = ["none", "trim", "lower", "upper", "number", "boolean", "mask"];
const OUTPUT_FORMATS: OutputFormat[] = ["table", "json", "ndjson", "csv", "custom_template"];
const SAMPLE_MODES: SampleMode[] = ["all", "errors_only", "per_iteration", "percent"];
const META_COLS = ["vu", "iteration", "label", "status", "method", "valid", "errors", "at", "seq"];

type SubTab = "rules" | "output" | "caps";

const INPUT_CLS = "h-26 border-line bg-canvas px-6 font-mono text-[11px] text-primary";

interface ExtractDropdownOption {
  value: string;
  label: string;
}

function ExtractDropdown({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: ExtractDropdownOption[];
  onChange: (next: string) => void;
}) {
  const active = options.find((o) => o.value === value);
  return (
    <DropdownMenu className="block w-full">
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="xs"
            className="h-26 w-full justify-between border-line bg-canvas px-6 font-mono text-[11px] font-normal text-primary"
          >
            <span className="truncate">{active?.label ?? value}</span>
            <ChevronsUpDown className="size-12 shrink-0 text-secondary" />
          </Button>
        }
      />
      <DropdownMenuContent className="min-w-44 w-full max-h-240 overflow-y-auto">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{label}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
            {options.map((opt) => (
              <DropdownMenuRadioItem
                key={opt.value}
                value={opt.value}
                className="font-mono text-[11px]"
              >
                {opt.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ExtractPanel({ config, onSave }: ExtractPanelProps) {
  const [draft, setDraft] = useState<ExtractConfig>(config);
  const [tab, setTab] = useState<SubTab>("rules");
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [staticKey, setStaticKey] = useState("");
  const [staticVal, setStaticVal] = useState("");

  useEffect(() => {
    setDraft(config);
    setErrors([]);
  }, [config]);

  const updateRule = (idx: number, patch: Partial<ExtractRule>) => {
    setDraft((prev) => ({
      ...prev,
      rules: prev.rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)),
    }));
  };

  const addRule = () => {
    setDraft((prev) => ({
      ...prev,
      enabled: true,
      rules: [
        ...prev.rules,
        {
          name: `field_${prev.rules.length + 1}`,
          source: "json",
          path: "$.id",
          matchLabel: "",
          matchMethod: "",
          matchStatus: "",
          validateOp: "none",
          validateValue: "",
          transform: "none",
          required: false,
        },
      ],
    }));
  };

  const removeRule = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      rules: prev.rules.filter((_, i) => i !== idx),
    }));
  };

  const updateOutput = (patch: Partial<OutputConfig>) => {
    setDraft((prev) => ({ ...prev, output: { ...prev.output, ...patch } }));
  };

  const updateCaps = (patch: Partial<ExtractCaps>) => {
    setDraft((prev) => ({ ...prev, caps: { ...prev.caps, ...patch } }));
  };

  const toggleMetaCol = (col: string) => {
    const current = draft.output.metadataColumns;
    const next = current.includes(col) ? current.filter((c) => c !== col) : [...current, col];
    updateOutput({ metadataColumns: next });
  };

  const addStaticField = () => {
    const k = staticKey.trim();
    if (!k) return;
    updateOutput({ staticFields: { ...draft.output.staticFields, [k]: staticVal } });
    setStaticKey("");
    setStaticVal("");
  };

  const handleSave = async () => {
    setSaving(true);
    setErrors([]);
    try {
      const check = await validateExtractConfig(draft);
      if (!check.valid) {
        setErrors(check.errors);
        return;
      }
      await onSave(draft);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 1600);
    } catch (err) {
      setErrors([err instanceof Error ? err.message : "Failed to save extraction config."]);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas">
      {/* Header */}
      <div className="flex h-34 shrink-0 items-center justify-between gap-8 border-b border-line bg-subtle/20 px-10">
        <div className="flex items-center gap-10">
          <label className="flex cursor-pointer items-center gap-6 text-[11.5px] font-medium text-primary">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => setDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
              className="size-13 accent-primary"
            />
            Extract &amp; Sink
          </label>
          <div className="flex items-center gap-2 border-l border-line pl-10">
            {(["rules", "output", "caps"] as SubTab[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={cn(
                  "h-22 cursor-pointer rounded-control px-8 text-[11px] font-medium capitalize transition-colors",
                  tab === t
                    ? "bg-subtle text-primary"
                    : "text-secondary hover:bg-subtle/60 hover:text-primary",
                )}
              >
                {t === "caps" ? "Caps & Settings" : t}
                {t === "rules" && draft.rules.length > 0 && (
                  <span className="ml-4 font-mono text-[10px] text-secondary">
                    {draft.rules.length}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => setDraft(DEFAULT_EXTRACT_CONFIG)}
            className="h-22 cursor-pointer rounded-control border border-line px-7 text-[11px] text-secondary hover:bg-subtle hover:text-primary"
          >
            Reset
          </button>
          <Button size="xs" onClick={() => void handleSave()} disabled={saving} className="h-22">
            {savedNotice ? <Check className="size-11" /> : <Save className="size-11" />}
            {saving ? "Saving…" : savedNotice ? "Saved" : "Save"}
          </Button>
        </div>
      </div>

      {errors.length > 0 && (
        <div
          role="alert"
          className="flex shrink-0 flex-col gap-2 border-b border-rose-500/25 bg-rose-500/10 px-12 py-6 text-[11px] text-rose-700 dark:text-rose-300"
        >
          {errors.map((err) => (
            <div key={err} className="flex items-center gap-6">
              <AlertTriangle className="size-12 shrink-0" />
              <span>{err}</span>
            </div>
          ))}
        </div>
      )}

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-auto p-12">
        {tab === "rules" && (
          <div className="flex flex-col gap-10">
            <div className="flex items-center justify-between">
              <p className="text-[11.5px] text-secondary">
                No-code rules extracted via stock k6 stdout (zero reverse HTTP, works on local &amp;
                remote SSH runners).
              </p>
              <Button size="xs" variant="outline" onClick={addRule} className="h-24 border-line">
                <Plus className="size-12" /> Add rule
              </Button>
            </div>

            {draft.rules.length === 0 ? (
              <div className="rounded-control border border-dashed border-line px-16 py-24 text-center text-[12px] text-secondary">
                No extract rules yet. Click <strong>Add rule</strong> to capture JSON fields,
                headers, cookies, status codes, timings, or regex matches from every iteration.
              </div>
            ) : (
              <div className="flex flex-col gap-8">
                {draft.rules.map((rule, idx) => (
                  <div
                    key={`${idx}-${rule.name}`}
                    className="grid grid-cols-1 items-end gap-6 rounded-control border border-line bg-subtle/15 p-8 md:grid-cols-12"
                  >
                    <div className="md:col-span-2">
                      <label className="mb-2 block text-[10px] uppercase tracking-wider text-secondary">
                        Column / Name
                      </label>
                      <Input
                        value={rule.name}
                        onChange={(e) => updateRule(idx, { name: e.target.value })}
                        placeholder="order_id"
                        className={INPUT_CLS}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="mb-2 block text-[10px] uppercase tracking-wider text-secondary">
                        Source
                      </label>
                      <ExtractDropdown
                        label="Source"
                        value={rule.source}
                        options={SOURCES.map((s) => ({ value: s, label: s }))}
                        onChange={(v) => updateRule(idx, { source: v as ExtractSource })}
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="mb-2 block text-[10px] uppercase tracking-wider text-secondary">
                        Path / Pattern
                      </label>
                      <Input
                        value={rule.path}
                        onChange={(e) => updateRule(idx, { path: e.target.value })}
                        placeholder={rule.source === "header" ? "x-request-id" : "$.data.id"}
                        className={INPUT_CLS}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="mb-2 block text-[10px] uppercase tracking-wider text-secondary">
                        Match Label
                      </label>
                      <Input
                        value={rule.matchLabel}
                        onChange={(e) => updateRule(idx, { matchLabel: e.target.value })}
                        placeholder="POST /orders"
                        className={INPUT_CLS}
                      />
                    </div>
                    <div className="md:col-span-1">
                      <label className="mb-2 block text-[10px] uppercase tracking-wider text-secondary">
                        Status
                      </label>
                      <Input
                        value={rule.matchStatus}
                        onChange={(e) => updateRule(idx, { matchStatus: e.target.value })}
                        placeholder="2xx"
                        className={INPUT_CLS}
                      />
                    </div>
                    <div className="flex items-end justify-end md:col-span-2">
                      <button
                        type="button"
                        aria-label="Delete rule"
                        onClick={() => removeRule(idx)}
                        className="lt-toolbar-btn text-secondary hover:text-destructive"
                      >
                        <Trash2 className="size-13" />
                      </button>
                    </div>

                    <div className="md:col-span-2">
                      <label className="mb-2 block text-[10px] uppercase tracking-wider text-secondary">
                        Validate
                      </label>
                      <ExtractDropdown
                        label="Validate"
                        value={rule.validateOp}
                        options={VALIDATORS.map((v) => ({ value: v, label: v }))}
                        onChange={(v) => updateRule(idx, { validateOp: v as ValidateOp })}
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="mb-2 block text-[10px] uppercase tracking-wider text-secondary">
                        Expected Value
                      </label>
                      <Input
                        value={rule.validateValue}
                        onChange={(e) => updateRule(idx, { validateValue: e.target.value })}
                        placeholder="uuid / 200 / ^ord_"
                        className={INPUT_CLS}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="mb-2 block text-[10px] uppercase tracking-wider text-secondary">
                        Transform
                      </label>
                      <ExtractDropdown
                        label="Transform"
                        value={rule.transform}
                        options={TRANSFORMS.map((tr) => ({ value: tr, label: tr }))}
                        onChange={(v) => updateRule(idx, { transform: v as TransformOp })}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="mb-2 block text-[10px] uppercase tracking-wider text-secondary">
                        Method
                      </label>
                      <Input
                        value={rule.matchMethod}
                        onChange={(e) => updateRule(idx, { matchMethod: e.target.value })}
                        placeholder="ANY"
                        className={INPUT_CLS}
                      />
                    </div>
                    <label className="flex items-end gap-5 pb-4 text-[11px] text-secondary md:col-span-3">
                      <input
                        type="checkbox"
                        checked={rule.required}
                        onChange={(e) => updateRule(idx, { required: e.target.checked })}
                        className="size-12 accent-primary"
                      />
                      Required (mark row invalid if empty)
                    </label>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "output" && (
          <div className="grid max-w-760 grid-cols-1 gap-12 md:grid-cols-2">
            <div>
              <label className="mb-4 block text-[11px] font-medium text-primary">
                Target Table Sink
              </label>
              <Input
                value={draft.output.tableName}
                onChange={(e) => updateOutput({ tableName: e.target.value })}
                placeholder="Leave blank for preview/export only"
                className={INPUT_CLS}
              />
              <p className="mt-3 text-[10.5px] text-secondary">
                Table ID or name. Rows append via RBAC-checked <code>capture_records</code>.
              </p>
            </div>

            <div>
              <label className="mb-4 block text-[11px] font-medium text-primary">
                Default Output Format
              </label>
              <ExtractDropdown
                label="Output Format"
                value={draft.output.format}
                options={OUTPUT_FORMATS.map((f) => ({ value: f, label: f }))}
                onChange={(v) => updateOutput({ format: v as OutputFormat })}
              />
            </div>

            <div>
              <label className="mb-4 block text-[11px] font-medium text-primary">
                Upsert Key Column (optional)
              </label>
              <Input
                value={draft.output.upsertBy}
                onChange={(e) => updateOutput({ upsertBy: e.target.value })}
                placeholder="Auto: _extract_key when dedupe enabled"
                className={INPUT_CLS}
              />
            </div>

            <div>
              <label className="mb-4 block text-[11px] font-medium text-primary">
                CSV Delimiter
              </label>
              <ExtractDropdown
                label="CSV Delimiter"
                value={draft.output.csvDelimiter}
                options={[
                  { value: ",", label: "Comma (,)" },
                  { value: ";", label: "Semicolon (;)" },
                  { value: "\\t", label: "Tab (\\t)" },
                  { value: "|", label: "Pipe (|)" },
                ]}
                onChange={(v) => updateOutput({ csvDelimiter: v })}
              />
            </div>

            <div className="flex flex-wrap gap-14 md:col-span-2">
              {(
                [
                  ["createIfMissing", "Create table if missing"],
                  ["autoAddColumns", "Auto-add columns"],
                  ["dedupe", "Idempotent dedupe key"],
                  ["onlyValid", "Only valid rows"],
                  ["includeMetadata", "Include metadata columns"],
                  ["includeHeader", "Include CSV header"],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center gap-5 text-[11.5px] text-secondary"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(draft.output[key])}
                    onChange={(e) => updateOutput({ [key]: e.target.checked })}
                    className="size-12 accent-primary"
                  />
                  {label}
                </label>
              ))}
            </div>

            {draft.output.includeMetadata && (
              <div className="md:col-span-2">
                <label className="mb-4 block text-[11px] font-medium text-primary">
                  Metadata Columns
                </label>
                <div className="flex flex-wrap gap-6">
                  {META_COLS.map((col) => {
                    const active = draft.output.metadataColumns.includes(col);
                    return (
                      <button
                        key={col}
                        type="button"
                        onClick={() => toggleMetaCol(col)}
                        className={cn(
                          "cursor-pointer rounded-control border px-7 py-3 font-mono text-[10.5px] transition-colors",
                          active
                            ? "border-primary/40 bg-subtle text-primary"
                            : "border-line text-secondary hover:text-primary",
                        )}
                      >
                        {col}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="md:col-span-2">
              <label className="mb-4 block text-[11px] font-medium text-primary">
                Custom Line Template
              </label>
              <Input
                value={draft.output.customTemplate}
                onChange={(e) => updateOutput({ customTemplate: e.target.value })}
                placeholder="{vu},{iteration},{label},{order_id},{status}"
                className={INPUT_CLS}
              />
              <p className="mt-3 text-[10.5px] text-secondary">
                Safe <code>{"{column}"}</code> substitution used when exporting with{" "}
                <code>custom_template</code>.
              </p>
            </div>

            <div className="md:col-span-2">
              <label className="mb-4 block text-[11px] font-medium text-primary">
                Static Extra Fields
              </label>
              <div className="mb-6 flex gap-6">
                <Input
                  value={staticKey}
                  onChange={(e) => setStaticKey(e.target.value)}
                  placeholder="env"
                  className={cn(INPUT_CLS, "w-160")}
                />
                <Input
                  value={staticVal}
                  onChange={(e) => setStaticVal(e.target.value)}
                  placeholder="staging"
                  className={cn(INPUT_CLS, "w-200")}
                />
                <Button
                  size="xs"
                  variant="outline"
                  onClick={addStaticField}
                  className="h-26 border-line"
                >
                  Add
                </Button>
              </div>
              <div className="flex flex-wrap gap-6">
                {Object.entries(draft.output.staticFields).map(([k, v]) => (
                  <span
                    key={k}
                    className="inline-flex items-center gap-6 rounded-control border border-line bg-subtle/40 px-7 py-2 font-mono text-[10.5px]"
                  >
                    <span className="text-primary">{k}</span>=
                    <span className="text-secondary">{v}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...draft.output.staticFields };
                        delete next[k];
                        updateOutput({ staticFields: next });
                      }}
                      className="cursor-pointer text-secondary hover:text-destructive"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "caps" && (
          <div className="grid max-w-760 grid-cols-1 gap-10 md:grid-cols-3">
            {(
              [
                ["maxRowsPerRun", "Max rows / run", "1 – 100,000", 1, 100000],
                ["maxRules", "Max rules", "1 – 64", 1, 64],
                ["maxFieldBytes", "Max field bytes", "64 – 16,384", 64, 16384],
                ["maxRegexLen", "Max regex length", "16 – 256", 16, 256],
                ["maxChunkBytes", "Remote chunk bytes", "16 KB – 4 MB", 16384, 4194304],
                ["maxPreviewRows", "UI preview rows", "10 – 1,000", 10, 1000],
                ["flushBatchSize", "Table flush batch", "1 – 500", 1, 500],
              ] as const
            ).map(([key, label, hint, min, max]) => (
              <div key={key}>
                <label className="mb-3 block text-[11px] font-medium text-primary">{label}</label>
                <Input
                  type="number"
                  min={min}
                  max={max}
                  value={draft.caps[key]}
                  onChange={(e) => updateCaps({ [key]: Number(e.target.value) || min })}
                  className={INPUT_CLS}
                />
                <span className="mt-2 block text-[10px] text-secondary">Ceiling: {hint}</span>
              </div>
            ))}

            <div>
              <label className="mb-3 block text-[11px] font-medium text-primary">Sample Mode</label>
              <ExtractDropdown
                label="Sample Mode"
                value={draft.caps.sampleMode}
                options={SAMPLE_MODES.map((m) => ({ value: m, label: m }))}
                onChange={(v) => updateCaps({ sampleMode: v as SampleMode })}
              />
            </div>

            <div>
              <label className="mb-3 block text-[11px] font-medium text-primary">
                Sample Percent
              </label>
              <Input
                type="number"
                min={0.1}
                max={100}
                step={0.5}
                value={draft.caps.samplePercent}
                onChange={(e) => updateCaps({ samplePercent: Number(e.target.value) || 100 })}
                className={INPUT_CLS}
              />
              <span className="mt-2 block text-[10px] text-secondary">Used in percent mode</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
