import {
  AlertTriangle as IconAlertTriangle,
  Check as IconCheck,
  Copy as IconCopy,
  Hash as IconHash,
  Phone as IconPhone,
  Play as IconPlayerPlay,
  Plus as IconPlus,
  RefreshCw as IconRefresh,
  Trash2 as IconTrash,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerChanges } from "@/api/live-sync";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import {
  type NextSequenceValue,
  type PrefixPoolEntry,
  type SequenceSpec,
  sequencesApi,
} from "../sequences-api";

export function SequencesPanel() {
  const [sequences, setSequences] = useState<SequenceSpec[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SequenceSpec | null>(null);
  const [lastSample, setLastSample] = useState<Record<string, NextSequenceValue>>({});

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await sequencesApi.list();
      setSequences(list);
    } catch (err) {
      toast.error(
        "Failed to load sequences",
        err instanceof Error ? err.message : "Could not load sequences.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useServerChanges(["sequences"], () => void refresh());

  const handleNext = async (seq: SequenceSpec) => {
    try {
      const res = await sequencesApi.next(seq.name);
      setLastSample((prev) => ({ ...prev, [seq.id]: res }));
      await navigator.clipboard?.writeText(res.formatted).catch(() => undefined);
      if (res.warning) {
        toast.warning(res.formatted, res.warning);
      } else {
        toast.success(`Next ${seq.name}: ${res.formatted}`, "Copied to clipboard");
      }
      void refresh();
    } catch (err) {
      toast.error(
        `Failed to advance ${seq.name}`,
        err instanceof Error ? err.message : "Sequence error",
      );
    }
  };

  const handleReset = async (seq: SequenceSpec) => {
    try {
      await sequencesApi.reset(seq.id);
      toast.success(`Reset sequence "${seq.name}"`);
      void refresh();
    } catch (err) {
      toast.error("Reset failed", err instanceof Error ? err.message : "Could not reset sequence.");
    }
  };

  const handleDelete = async (seq: SequenceSpec) => {
    try {
      await sequencesApi.delete(seq.id);
      toast.success(`Deleted sequence "${seq.name}"`);
      void refresh();
    } catch (err) {
      toast.error(
        "Delete failed",
        err instanceof Error ? err.message : "Could not delete sequence.",
      );
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      <div className="flex shrink-0 items-center justify-between border-b border-line px-20 py-14">
        <div>
          <h2 className="text-[15px] font-semibold text-primary">
            Sequential Objects &amp; Number Pools
          </h2>
          <p className="text-[12px] text-secondary">
            High-TPS atomic sequences with Hi-Lo block caching and automatic NANP (NPA-NXX-XXXX)
            rollover. Use <code className="font-mono text-primary">{"{{$seq('Name')}}"}</code> or{" "}
            <code className="font-mono text-primary">pw.seq.next(&quot;Name&quot;)</code> in API
            Client.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setDialogOpen(true);
          }}
          className="gap-6"
        >
          <IconPlus className="size-14" />
          <span>New Sequence</span>
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-20">
        {loading && sequences.length === 0 ? (
          <div className="py-40 text-center text-[12px] text-secondary">Loading sequences…</div>
        ) : sequences.length === 0 ? (
          <div className="mx-auto flex max-w-[460px] flex-col items-center gap-10 rounded-xl border border-dashed border-line bg-subtle/20 p-28 text-center">
            <IconHash className="size-24 text-secondary/50" />
            <div className="text-[14px] font-semibold text-primary">No sequences created yet</div>
            <p className="text-[12px] text-secondary leading-relaxed">
              Create a high-performance sequence or NANP phone number pool with automatic exhaustion
              alerts and zero-duplicate concurrency.
            </p>
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
              className="gap-6"
            >
              <IconPlus className="size-14" />
              <span>Create First Sequence</span>
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-14 md:grid-cols-2 xl:grid-cols-3">
            {sequences.map((seq) => {
              const sample = lastSample[seq.id];
              const activeSlice =
                seq.prefix_pool.length > 0 ? seq.prefix_pool[seq.prefix_index] : null;
              return (
                <div
                  key={seq.id}
                  className="flex flex-col justify-between gap-12 rounded-xl border border-line bg-field p-16 transition-colors hover:border-line-focus/50"
                >
                  <div className="flex flex-col gap-8">
                    <div className="flex items-start justify-between gap-8">
                      <div className="min-w-0">
                        <div className="flex items-center gap-6">
                          <span className="truncate font-mono text-[13px] font-semibold text-primary">
                            {seq.name}
                          </span>
                          {seq.exhausted ? (
                            <Badge variant="bad">Exhausted</Badge>
                          ) : seq.near_exhaustion ? (
                            <Badge
                              variant="secondary"
                              className="gap-4 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            >
                              <IconAlertTriangle className="size-11" />
                              Near Limit
                            </Badge>
                          ) : (
                            <Badge variant="good">Active</Badge>
                          )}
                        </div>
                        {seq.description && (
                          <p className="mt-2 truncate text-[12px] text-secondary">
                            {seq.description}
                          </p>
                        )}
                      </div>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => void handleNext(seq)}
                        disabled={seq.exhausted}
                        className="h-26 shrink-0 gap-4 px-8 text-[11px]"
                        title="Fetch and copy next value"
                      >
                        <IconPlayerPlay className="size-12 text-emerald-500" />
                        <span>Next</span>
                      </Button>
                    </div>

                    {/* Configuration summary */}
                    <div className="grid grid-cols-2 gap-6 rounded-lg border border-line/60 bg-canvas p-10 text-[11px]">
                      <div>
                        <span className="text-secondary">Range:</span>{" "}
                        <span className="font-mono font-medium text-primary">
                          {seq.min_value}..{seq.max_value}
                        </span>
                      </div>
                      <div>
                        <span className="text-secondary">Step / Cache:</span>{" "}
                        <span className="font-mono font-medium text-primary">
                          +{seq.increment_by} / {seq.cache_size}
                        </span>
                      </div>
                      <div className="col-span-2 truncate">
                        <span className="text-secondary">Template:</span>{" "}
                        <code className="font-mono font-medium text-primary">
                          {seq.format_template}
                        </code>
                      </div>
                      {activeSlice && (
                        <div className="col-span-2 flex items-center gap-6">
                          <IconPhone className="size-12 text-sky-500 shrink-0" />
                          <span className="text-secondary">Active NPA-NXX:</span>
                          <span className="font-mono font-semibold text-primary">
                            {activeSlice.npa}-{activeSlice.nxx}
                          </span>
                          <span className="ml-auto text-[11px] text-secondary">
                            Slice {seq.prefix_index + 1}/{seq.prefix_pool.length}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Usage progress & exhaustion warning */}
                    <div className="flex flex-col gap-4">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-secondary">
                          Remaining:{" "}
                          <strong className="font-mono text-primary">
                            {seq.remaining.toLocaleString()}
                          </strong>
                        </span>
                        <span className="font-mono text-secondary">{seq.usage_pct}% used</span>
                      </div>
                      <div className="h-6 w-full overflow-hidden rounded-full bg-subtle">
                        <div
                          className={cn(
                            "h-full transition-[color,background-color,border-color,opacity,transform] duration-300",
                            seq.exhausted
                              ? "bg-rose-500"
                              : seq.near_exhaustion
                                ? "bg-amber-500"
                                : "bg-emerald-500",
                          )}
                          style={{ width: `${Math.min(100, Math.max(2, seq.usage_pct))}%` }}
                        />
                      </div>
                    </div>

                    {sample && (
                      <div className="flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/8 px-10 py-6 font-mono text-[12px]">
                        <span className="truncate font-semibold text-emerald-700 dark:text-emerald-300">
                          {sample.formatted}
                        </span>
                        <IconCheck className="size-13 shrink-0 text-emerald-500" />
                      </div>
                    )}
                  </div>

                  {/* Card footer actions */}
                  <div className="flex items-center justify-between border-t border-line/60 pt-10">
                    <div className="flex items-center gap-6">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          void navigator.clipboard.writeText(`{{$seq('${seq.name}')}}`);
                          toast.success(`Copied {{$seq('${seq.name}')}}`);
                        }}
                        className="h-24 gap-4 px-6 text-[11px] text-secondary hover:text-primary"
                      >
                        <IconCopy className="size-12" />
                        <span>Token</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          setEditing(seq);
                          setDialogOpen(true);
                        }}
                        className="h-24 px-8 text-[11px] text-secondary hover:text-primary"
                      >
                        Configure
                      </Button>
                    </div>
                    <div className="flex items-center gap-4">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => void handleReset(seq)}
                        title="Reset sequence cursor"
                      >
                        <IconRefresh className="size-13 text-secondary hover:text-primary" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => void handleDelete(seq)}
                        title="Delete sequence"
                      >
                        <IconTrash className="size-13 text-rose-500" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <SequenceFormDialog
        open={dialogOpen}
        editing={editing}
        onClose={() => setDialogOpen(false)}
        onSaved={() => {
          setDialogOpen(false);
          void refresh();
        }}
      />
    </div>
  );
}

function SequenceFormDialog({
  open,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: SequenceSpec | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [minVal, setMinVal] = useState("1");
  const [maxVal, setMaxVal] = useState("1000000");
  const [incrementBy, setIncrementBy] = useState("1");
  const [cacheSize, setCacheSize] = useState("100");
  const [zeroPad, setZeroPad] = useState("0");
  const [formatTemplate, setFormatTemplate] = useState("{value}");
  const [alertThreshold, setAlertThreshold] = useState("80");
  const [cycle, setCycle] = useState(false);
  const [poolText, setPoolText] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setDescription(editing.description);
      setMinVal(String(editing.min_value));
      setMaxVal(String(editing.max_value));
      setIncrementBy(String(editing.increment_by));
      setCacheSize(String(editing.cache_size));
      setZeroPad(String(editing.zero_pad));
      setFormatTemplate(editing.format_template);
      setAlertThreshold(String(editing.alert_threshold_pct));
      setCycle(editing.cycle);
      setPoolText(editing.prefix_pool.map((p) => `${p.npa}-${p.nxx}`).join("\n"));
    } else {
      setName("");
      setDescription("");
      setMinVal("1");
      setMaxVal("1000000");
      setIncrementBy("1");
      setCacheSize("100");
      setZeroPad("0");
      setFormatTemplate("{value}");
      setAlertThreshold("80");
      setCycle(false);
      setPoolText("");
    }
  }, [open, editing]);

  const applyPreset = (preset: "order" | "invoice" | "license" | "nanp") => {
    if (preset === "order") {
      if (!name.trim()) setName("OrderSeq");
      setDescription("Sequential order IDs with year/month prefix");
      setMinVal("1");
      setMaxVal("999999");
      setIncrementBy("1");
      setCacheSize("100");
      setZeroPad("5");
      setFormatTemplate("ORD-{YYYY}{MM}-{seq}");
      setAlertThreshold("80");
      setPoolText("");
    } else if (preset === "invoice") {
      if (!name.trim()) setName("InvoiceSeq");
      setDescription("Sequential invoice numbers");
      setMinVal("1");
      setMaxVal("999999");
      setIncrementBy("1");
      setCacheSize("100");
      setZeroPad("6");
      setFormatTemplate("INV-{YYYY}-{seq}");
      setAlertThreshold("80");
      setPoolText("");
    } else if (preset === "license") {
      if (!name.trim()) setName("LicenseKey");
      setDescription("Randomized license/coupon keys with sequential suffix");
      setMinVal("1");
      setMaxVal("99999");
      setIncrementBy("1");
      setCacheSize("100");
      setZeroPad("4");
      setFormatTemplate("LIC-{alpha4}-{hex4}-{seq}");
      setAlertThreshold("80");
      setPoolText("");
    } else {
      if (!name.trim()) setName("PhoneSeq");
      setDescription("NANP 10-digit composite sequence with automatic NPA-NXX rollover");
      setMinVal("0");
      setMaxVal("9999");
      setIncrementBy("1");
      setCacheSize("200");
      setZeroPad("4");
      setFormatTemplate("{npa}-{nxx}-{line}");
      setAlertThreshold("80");
      if (!poolText.trim()) {
        setPoolText("212-555\n415-890\n650-253");
      }
    }
  };

  const parsePool = (): PrefixPoolEntry[] => {
    return poolText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const [npa = "", nxx = ""] = line.split(/[-,\s]+/);
        return { npa: npa.trim(), nxx: nxx.trim() };
      })
      .filter((e) => Boolean(e.npa));
  };

  const previewValue = useMemo(() => {
    const startNum = Number(minVal) || 1;
    const pad = Math.max(0, Number(zeroPad) || 0);
    const padded = pad > 0 ? String(startNum).padStart(pad, "0") : String(startNum);
    const now = new Date();
    const pool = parsePool();
    const first = pool[0];
    const tokens: Record<string, string> = {
      value: padded,
      seq: padded,
      line: padded,
      raw: String(startNum),
      YYYY: String(now.getUTCFullYear()),
      YY: String(now.getUTCFullYear()).slice(-2),
      MM: String(now.getUTCMonth() + 1).padStart(2, "0"),
      DD: String(now.getUTCDate()).padStart(2, "0"),
      HH: String(now.getUTCHours()).padStart(2, "0"),
      mm: String(now.getUTCMinutes()).padStart(2, "0"),
      ss: String(now.getUTCSeconds()).padStart(2, "0"),
      uuid: "550e8400-e29b-41d4-a716-446655440000",
      hex4: "A3F9",
      hex8: "A3F910C2",
      alpha4: "KZQW",
      alnum6: "A7B9X2",
      npa: first?.npa || "212",
      nxx: first?.nxx || "555",
    };
    const tpl = formatTemplate.trim() || "{value}";
    return tpl.replace(/\{([A-Za-z0-9_]+)\}/g, (m, k) => tokens[k] ?? m);
  }, [formatTemplate, minVal, zeroPad, poolText]);

  const submit = async () => {
    setBusy(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        min_value: Number(minVal),
        max_value: Number(maxVal),
        increment_by: Number(incrementBy),
        cache_size: Number(cacheSize),
        zero_pad: Number(zeroPad),
        format_template: formatTemplate.trim() || "{value}",
        cycle,
        alert_threshold_pct: Number(alertThreshold),
        prefix_pool: parsePool(),
      };
      if (editing) {
        await sequencesApi.update(editing.id, payload);
        toast.success(`Updated sequence "${payload.name}"`);
      } else {
        await sequencesApi.create(payload);
        toast.success(`Created sequence "${payload.name}"`);
      }
      onSaved();
    } catch (err) {
      toast.error(
        "Failed to save sequence",
        err instanceof Error ? err.message : "Validation error",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent widthClass="max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${editing.name}` : "Create Sequence"}</DialogTitle>
          <DialogDescription>
            Configure atomic Hi-Lo block bounds, formatting template, and optional composite prefix
            pool.
          </DialogDescription>
          <div className="flex flex-wrap items-center gap-6 pt-6">
            <span className="text-[11px] font-medium text-secondary">Presets:</span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => applyPreset("order")}
              className="text-[11px]"
            >
              Order ID
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => applyPreset("invoice")}
              className="text-[11px]"
            >
              Invoice
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => applyPreset("license")}
              className="text-[11px]"
            >
              License Key
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => applyPreset("nanp")}
              className="gap-4 text-[11px]"
            >
              <IconPhone className="size-11 text-sky-500" />
              <span>NANP Phone</span>
            </Button>
          </div>
        </DialogHeader>

        <form
          className="flex flex-col gap-12 pt-8"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid grid-cols-2 gap-10">
            <div className="flex flex-col gap-4">
              <Label htmlFor="seq-name">Name</Label>
              <Input
                id="seq-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="OrderSeq"
                required
              />
            </div>
            <div className="flex flex-col gap-4">
              <Label htmlFor="seq-tpl">Format Template</Label>
              <Input
                id="seq-tpl"
                value={formatTemplate}
                onChange={(e) => setFormatTemplate(e.target.value)}
                placeholder="ORD-{YYYY}{MM}-{seq}"
                className="font-mono"
              />
            </div>
          </div>
          <p className="text-[11px] text-secondary -mt-6">
            Tokens: <code className="font-mono">{"{seq}"}</code>,{" "}
            <code className="font-mono">{"{raw}"}</code>,{" "}
            <code className="font-mono">{"{YYYY}"}</code>,{" "}
            <code className="font-mono">{"{MM}"}</code>, <code className="font-mono">{"{DD}"}</code>
            , <code className="font-mono">{"{uuid}"}</code>,{" "}
            <code className="font-mono">{"{hex4}"}</code>,{" "}
            <code className="font-mono">{"{alpha4}"}</code>,{" "}
            <code className="font-mono">{"{alnum6}"}</code>,{" "}
            <code className="font-mono">{"{npa}"}</code>,{" "}
            <code className="font-mono">{"{nxx}"}</code>
          </p>

          <div className="flex items-center justify-between rounded-md border border-line bg-subtle/40 px-10 py-6 -mt-4">
            <span className="text-[11px] font-medium text-secondary">Live Preview</span>
            <code className="font-mono text-[12px] font-semibold text-primary select-all">
              {previewValue}
            </code>
          </div>

          <div className="grid grid-cols-3 gap-8">
            <div className="flex flex-col gap-4">
              <Label htmlFor="seq-min">Start (Min)</Label>
              <Input
                id="seq-min"
                type="number"
                value={minVal}
                onChange={(e) => setMinVal(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-4">
              <Label htmlFor="seq-max">End (Max)</Label>
              <Input
                id="seq-max"
                type="number"
                value={maxVal}
                onChange={(e) => setMaxVal(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-4">
              <Label htmlFor="seq-pad">Zero Pad Digits</Label>
              <Input
                id="seq-pad"
                type="number"
                min={0}
                max={32}
                value={zeroPad}
                onChange={(e) => setZeroPad(e.target.value)}
              />
            </div>
          </div>

          <div className="border-t border-line pt-8">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex items-center gap-6 text-[11px] font-medium text-secondary hover:text-primary"
            >
              <span>
                {showAdvanced
                  ? "▾ Hide Advanced Options"
                  : "▸ Advanced Options (Step, Cache, Cycle, Prefix Pool)"}
              </span>
            </button>

            {showAdvanced && (
              <div className="mt-10 flex flex-col gap-10">
                <div className="grid grid-cols-3 gap-8 items-end">
                  <div className="flex flex-col gap-4">
                    <Label htmlFor="seq-step">Step</Label>
                    <Input
                      id="seq-step"
                      type="number"
                      min={1}
                      value={incrementBy}
                      onChange={(e) => setIncrementBy(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-4">
                    <Label htmlFor="seq-cache">Hi-Lo Cache</Label>
                    <Input
                      id="seq-cache"
                      type="number"
                      min={1}
                      value={cacheSize}
                      onChange={(e) => setCacheSize(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-4">
                    <Label htmlFor="seq-alert">Alert Threshold (%)</Label>
                    <Input
                      id="seq-alert"
                      type="number"
                      min={1}
                      max={100}
                      value={alertThreshold}
                      onChange={(e) => setAlertThreshold(e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-8">
                  <Switch checked={cycle} onCheckedChange={setCycle} id="seq-cycle" />
                  <Label htmlFor="seq-cycle" className="cursor-pointer">
                    Cycle back to Start when Max is reached
                  </Label>
                </div>

                <div className="flex flex-col gap-4">
                  <Label htmlFor="seq-pool">
                    Composite Prefix Pool (one entry per line, optional)
                  </Label>
                  <Textarea
                    id="seq-pool"
                    value={poolText}
                    onChange={(e) => setPoolText(e.target.value)}
                    placeholder={"US-EAST\nUS-WEST\nEU-CTRL"}
                    rows={3}
                    className="font-mono text-[12px]"
                  />
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="pt-4">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy || !name.trim()}>
              {busy ? "Saving..." : editing ? "Save Changes" : "Create Sequence"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
