import { Plus, Table2, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { type ServerTableSpec, tablesApi } from "../../tables/tables-api";

export interface SaveToTableDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  responseBody: string;
  responseStatus: number;
  responseDurationMs: number;
  responseUrl: string;
  requestName?: string;
  requestMethod?: string;
}

interface FieldDraft {
  id: string;
  enabled: boolean;
  column: string;
  path: string;
  value: unknown;
}

const PRIORITY_KEY_RE = /^(order_?id|transaction_?id|txn_?id|request_?id|id|phone|status|amount|total|customer_?id)$/i;

function flattenJsonFields(root: unknown, prefix = "", depth = 0): { path: string; column: string; value: unknown }[] {
  if (depth > 3 || root === null || root === undefined) return [];
  const results: { path: string; column: string; value: unknown }[] = [];
  if (typeof root !== "object") return results;

  if (Array.isArray(root)) {
    if (root.length > 0 && typeof root[0] === "object" && root[0] !== null) {
      return flattenJsonFields(root[0], `${prefix}[0]`, depth + 1);
    }
    if (prefix) {
      results.push({ path: prefix, column: prefix.split(".").pop() || "items", value: root });
    }
    return results;
  }

  for (const [key, val] of Object.entries(root as Record<string, unknown>)) {
    if (results.length >= 40) break;
    const path = prefix ? `${prefix}.${key}` : key;
    if (val !== null && typeof val === "object" && !Array.isArray(val) && depth < 2) {
      results.push(...flattenJsonFields(val, path, depth + 1));
    } else {
      results.push({ path, column: key, value: val });
    }
  }
  return results;
}

function previewValue(val: unknown): string {
  if (val === null) return "null";
  if (val === undefined) return "";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

export function SaveToTableDialog({
  open,
  onOpenChange,
  responseBody,
  responseStatus,
  responseDurationMs,
  responseUrl,
  requestName,
  requestMethod,
}: SaveToTableDialogProps) {
  const [tables, setTables] = useState<ServerTableSpec[]>([]);
  const [tableName, setTableName] = useState("Captured Orders");
  const [upsertBy, setUpsertBy] = useState("");
  const [includeMeta, setIncludeMeta] = useState(true);
  const [saving, setSaving] = useState(false);

  const detectedFields = useMemo(() => {
    try {
      const parsed = JSON.parse(responseBody) as unknown;
      return flattenJsonFields(parsed);
    } catch {
      return [];
    }
  }, [responseBody]);

  const [fields, setFields] = useState<FieldDraft[]>([]);

  useEffect(() => {
    if (!open) return;
    void tablesApi
      .list()
      .then((list) => {
        setTables(list);
        if (list.length > 0 && tableName === "Captured Orders") {
          // Keep user-typed custom name if already changed, otherwise offer existing or default
        }
      })
      .catch(() => {
        // Offline or empty
      });
  }, [open, tableName]);

  useEffect(() => {
    if (!open) return;
    const hasPriority = detectedFields.some((f) => PRIORITY_KEY_RE.test(f.column));
    const initial = detectedFields.map((f, idx) => ({
      id: `f_${idx}`,
      enabled: hasPriority ? PRIORITY_KEY_RE.test(f.column) : idx < 5,
      column: f.column,
      path: f.path,
      value: f.value,
    }));
    if (initial.length === 0) {
      initial.push({
        id: "f_body",
        enabled: true,
        column: "response_body",
        path: "$body",
        value: responseBody.slice(0, 4000),
      });
    }
    setFields(initial);

    const candidatePk = initial.find((f) => f.enabled && /id$/i.test(f.column));
    setUpsertBy(candidatePk ? candidatePk.column : "");
  }, [open, detectedFields, responseBody]);

  const handleSave = async () => {
    const cleanTable = tableName.trim();
    if (!cleanTable) {
      toast.error("Please enter a target table name.");
      return;
    }

    const record: Record<string, unknown> = {};
    for (const f of fields) {
      if (!f.enabled) continue;
      const col = f.column.trim();
      if (!col) continue;
      record[col] = f.value;
    }

    if (includeMeta) {
      record.http_status = responseStatus;
      record.duration_ms = Math.round(responseDurationMs);
      record.request_url = responseUrl;
    }

    if (Object.keys(record).length === 0) {
      toast.error("Select at least one field or enable response metadata.");
      return;
    }

    setSaving(true);
    try {
      const res = await tablesApi.capture({
        table: cleanTable,
        records: [record],
        upsert_by: upsertBy.trim() || null,
        create_if_missing: true,
        auto_add_columns: true,
        source: {
          source: "api_client_ui",
          request_name: requestName || "API Request",
          method: requestMethod || "GET",
          url: responseUrl,
          status: responseStatus,
          duration_ms: responseDurationMs,
        },
      });
      toast.success(
        res.updated > 0
          ? `Updated record in "${res.table_name}" (${res.total_rows} total rows)`
          : `Saved record to "${res.table_name}" (${res.total_rows} total rows)`,
      );
      onOpenChange(false);
    } catch (err) {
      toast.error("Failed to save to table", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-560">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-8 text-base">
            <Table2 className="size-16 text-action" />
            Save Response Details to Table
          </DialogTitle>
          <DialogDescription>
            Extract order IDs, payload values, and request metadata into a persistent Table for review or export.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-12 py-4 max-h-[60vh] overflow-y-auto pr-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-10">
            <div className="flex flex-col gap-4">
              <label className="text-caption font-medium text-primary">Target Table Name</label>
              <Input
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                list="api-client-table-suggestions"
                placeholder="e.g. Captured Orders"
                className="h-32 text-caption"
              />
              <datalist id="api-client-table-suggestions">
                {tables.map((t) => (
                  <option key={t.id} value={t.name} />
                ))}
              </datalist>
            </div>

            <div className="flex flex-col gap-4">
              <label className="text-caption font-medium text-primary">
                Upsert Key Column (optional)
              </label>
              <Input
                value={upsertBy}
                onChange={(e) => setUpsertBy(e.target.value)}
                placeholder="e.g. order_id (leave blank to append)"
                className="h-32 text-caption font-mono"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-md border border-line bg-subtle/40 px-10 py-6">
            <span className="text-caption text-primary">
              Include HTTP status, duration & URL columns
            </span>
            <Switch checked={includeMeta} onCheckedChange={setIncludeMeta} />
          </div>

          <div className="flex flex-col gap-6">
            <div className="flex items-center justify-between">
              <span className="text-caption font-semibold text-secondary uppercase tracking-wider">
                Extracted Fields ({fields.filter((f) => f.enabled).length} selected)
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="h-24 gap-4 text-[11px]"
                onClick={() =>
                  setFields((prev) => [
                    ...prev,
                    {
                      id: `f_custom_${Date.now()}`,
                      enabled: true,
                      column: "custom_field",
                      path: "$manual",
                      value: "",
                    },
                  ])
                }
              >
                <Plus className="size-12" />
                Add Custom Field
              </Button>
            </div>

            <div className="flex flex-col divide-y divide-line rounded-md border border-line overflow-hidden">
              {fields.map((field) => (
                <div key={field.id} className="grid grid-cols-[20px_1fr_1fr_24px] items-center gap-8 px-8 py-6 text-caption bg-canvas">
                  <input
                    type="checkbox"
                    checked={field.enabled}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((item) =>
                          item.id === field.id ? { ...item, enabled: e.target.checked } : item,
                        ),
                      )
                    }
                    className="size-14 accent-primary cursor-pointer"
                  />
                  <Input
                    value={field.column}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((item) =>
                          item.id === field.id ? { ...item, column: e.target.value } : item,
                        ),
                      )
                    }
                    placeholder="Column name"
                    className="h-26 text-[11.5px] font-mono"
                  />
                  {field.path === "$manual" ? (
                    <Input
                      value={previewValue(field.value)}
                      onChange={(e) =>
                        setFields((prev) =>
                          prev.map((item) =>
                            item.id === field.id ? { ...item, value: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="Value"
                      className="h-26 text-[11.5px] font-mono"
                    />
                  ) : (
                    <span
                      className="truncate font-mono text-[11.5px] text-secondary px-4"
                      title={`${field.path}: ${previewValue(field.value)}`}
                    >
                      {previewValue(field.value)}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setFields((prev) => prev.filter((item) => item.id !== field.id))}
                    className="flex size-22 items-center justify-center rounded hover:bg-subtle text-secondary hover:text-rose-500 cursor-pointer"
                    title="Remove field"
                  >
                    <Trash2 className="size-12" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={saving}>
            {saving ? "Saving…" : "Save to Table"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
