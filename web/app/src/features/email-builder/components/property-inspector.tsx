import { usePuck } from "@puckeditor/core";
import { Check, Copy, Database, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { resolveTableByRef, useEmailBuilderData } from "../context/email-data-context";
import type { DataTableColumnDef } from "../types";

export function CustomPropertyInspector({ children }: { children: ReactNode }) {
  const { selectedItem, dispatch, getSelectorForId } = usePuck();
  const { tables, activeTableRef } = useEmailBuilderData();
  const [copiedVar, setCopiedVar] = useState<string | null>(null);

  const isDataTable =
    selectedItem?.type === "DataTableBlock" ||
    selectedItem?.type === "DirectoryTableBlock" ||
    selectedItem?.type === "LedgerTableBlock";
  const isRecordList = selectedItem?.type === "RecordListBlock";
  const currentTableRef =
    (typeof selectedItem?.props?.tableRef === "string" && selectedItem.props.tableRef) ||
    activeTableRef ||
    "";
  const boundTable = resolveTableByRef(tables, currentTableRef);

  const updateSelectedProps = (patch: Record<string, unknown>) => {
    if (!selectedItem) return;
    const id = String(selectedItem.props?.id || "");
    const selector = getSelectorForId(id);
    if (!selector) return;
    dispatch({
      type: "replace",
      destinationIndex: selector.index,
      destinationZone: selector.zone,
      data: {
        ...selectedItem,
        props: {
          ...selectedItem.props,
          ...patch,
        },
      },
    });
  };

  const applyAllTableColumns = () => {
    if (!boundTable) return;
    const cols: DataTableColumnDef[] = boundTable.columns.map((c) => ({
      key: c.name,
      label: selectedItem?.type === "LedgerTableBlock" ? c.name.toUpperCase() : c.name,
      align: c.type === "number" ? "right" : "left",
      format:
        c.type === "status"
          ? selectedItem?.type === "DirectoryTableBlock"
            ? "outline_status_pill"
            : selectedItem?.type === "LedgerTableBlock"
              ? "tag_soft"
              : "status_pill"
          : c.type === "url"
            ? "link"
            : c.type === "number"
              ? selectedItem?.type === "LedgerTableBlock"
                ? "currency"
                : "number"
              : selectedItem?.type === "LedgerTableBlock"
                ? "mono"
                : "text",
    }));
    updateSelectedProps({ tableRef: boundTable.name, columns: cols });
    toast.success(`Synced ${cols.length} columns from "${boundTable.name}"`);
  };

  const copyVariable = async (token: string) => {
    try {
      await navigator.clipboard.writeText(token);
      setCopiedVar(token);
      setTimeout(() => setCopiedVar(null), 1200);
      toast.success(`Copied ${token}`);
    } catch {
      toast.info(`Use ${token} in any text or button field`);
    }
  };

  const quickVars = [
    "{{table.name}}",
    "{{table.row_count}}",
    "{{now}}",
    ...(boundTable?.columns.slice(0, 5).map((c) => `{{row.${c.name}}}`) ?? []),
  ];

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {(isDataTable || isRecordList) && (
        <div className="border-b border-line bg-subtle/40 p-12">
          <div className="mb-8 flex items-center gap-6 text-xs font-semibold text-primary">
            <Database className="size-14 text-blue-500" />
            <span>Collected Data Binding</span>
          </div>
          <label className="mb-4 block text-[11px] font-medium text-secondary">
            Captured Table Source
            <select
              value={String(selectedItem?.props?.tableRef ?? "")}
              onChange={(e) => updateSelectedProps({ tableRef: e.target.value })}
              className="mt-4 h-32 w-full rounded-lg border border-input bg-field px-8 text-xs text-foreground focus:border-ring focus:outline-none"
            >
              <option value="">Use active report table ({activeTableRef || "none"})</option>
              {tables.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.name} ({t.rows.length} rows)
                </option>
              ))}
            </select>
          </label>
          {isDataTable && boundTable ? (
            <Button
              size="xs"
              variant="secondary"
              onClick={applyAllTableColumns}
              className="mt-6 w-full"
            >
              <Sparkles className="size-12" />
              Auto-fill columns from {boundTable.name}
            </Button>
          ) : null}
        </div>
      )}

      <div className="border-b border-line bg-canvas p-10">
        <div className="mb-6 text-[11px] font-medium text-secondary">
          Quick Data Variables (click to copy)
        </div>
        <div className="flex flex-wrap gap-4">
          {quickVars.map((token) => (
            <button
              key={token}
              type="button"
              onClick={() => void copyVariable(token)}
              className="inline-flex items-center gap-4 rounded-md border border-line bg-subtle/60 px-6 py-2 font-mono text-[10px] text-primary hover:border-line-focus hover:bg-subtle"
            >
              {copiedVar === token ? (
                <Check className="size-10 text-emerald-500" />
              ) : (
                <Copy className="size-10 text-secondary" />
              )}
              <span>{token}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

const COLOR_FIELD_RE = /(color|background)/i;

export function CustomTextField({
  field,
  name,
  value,
  onChange,
}: {
  field: { label?: string };
  name: string;
  value: string;
  onChange: (val: string) => void;
}) {
  const isColor = COLOR_FIELD_RE.test(name) && !name.toLowerCase().includes("url");
  const safeVal = typeof value === "string" ? value : "";

  return (
    <div className="flex flex-col gap-4">
      <span className="text-xs font-medium text-primary">{field.label || name}</span>
      {isColor ? (
        <div className="flex items-center gap-6">
          <input
            type="color"
            value={/^#[0-9a-fA-F]{6}$/.test(safeVal) ? safeVal : "#ffffff"}
            onChange={(e) => onChange(e.target.value)}
            aria-label={`${field.label || name} color picker`}
            className="h-32 w-36 shrink-0 cursor-pointer rounded-md border border-line bg-transparent p-2"
          />
          <Input
            value={safeVal}
            onChange={(e) => onChange(e.target.value)}
            placeholder="#ffffff"
            className="h-32 font-mono text-xs"
          />
        </div>
      ) : (
        <Input
          value={safeVal}
          onChange={(e) => onChange(e.target.value)}
          className="h-32 text-xs"
        />
      )}
    </div>
  );
}
