import { Check, Copy, Download, FileSpreadsheet } from "lucide-react";
import { useEffect, useState } from "react";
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
import { downloadFile, exportTableToCsv, exportTableToJson } from "../storage";
import { type TableExportFormat, tablesApi } from "../tables-api";
import type { TableRow, UserTable } from "../types";

export interface ExportTableDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  table: UserTable;
  filteredRows?: TableRow[];
}

const FORMATS: { id: TableExportFormat; label: string; ext: string }[] = [
  { id: "csv", label: "CSV", ext: ".csv" },
  { id: "json", label: "JSON", ext: ".json" },
  { id: "ndjson", label: "NDJSON", ext: ".ndjson" },
  { id: "sql", label: "SQL INSERT", ext: ".sql" },
  { id: "markdown", label: "Markdown", ext: ".md" },
];

export function ExportTableDialog({
  open,
  onOpenChange,
  table,
  filteredRows,
}: ExportTableDialogProps) {
  const [format, setFormat] = useState<TableExportFormat>("csv");
  const [selectedCols, setSelectedCols] = useState<string[]>([]);
  const [includeSource, setIncludeSource] = useState(false);
  const [onlyFiltered, setOnlyFiltered] = useState(false);
  const [sqlTableName, setSqlTableName] = useState("");
  const [preview, setPreview] = useState<string>("");
  const [filename, setFilename] = useState<string>("");
  const [mimeType, setMimeType] = useState<string>("text/plain");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedCols(table.columns.map((c) => c.id));
    setSqlTableName(
      table.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "") || "exported_table",
    );
  }, [open, table]);

  useEffect(() => {
    if (!open) return;
    const colIds = selectedCols.length > 0 ? selectedCols : table.columns.map((c) => c.id);
    const activeRows = onlyFiltered && filteredRows ? filteredRows : table.rows;
    const rowIds = onlyFiltered && filteredRows ? filteredRows.map((r) => r.id) : null;

    let cancelled = false;
    setLoading(true);
    void tablesApi
      .export(table.id, {
        format,
        column_ids: colIds,
        row_ids: rowIds,
        include_source: includeSource,
        sql_table_name: format === "sql" ? sqlTableName.trim() || null : null,
      })
      .then((res) => {
        if (cancelled) return;
        setPreview(res.content);
        setFilename(res.filename);
        setMimeType(res.mime_type);
      })
      .catch(() => {
        if (cancelled) return;
        // Fallback for local-only unsynced tables
        const cols = table.columns.filter((c) => colIds.includes(c.id));
        if (format === "json") {
          setPreview(exportTableToJson(cols, activeRows));
          setFilename(`${table.name}.json`);
          setMimeType("application/json");
        } else {
          setPreview(exportTableToCsv(cols, activeRows));
          setFilename(`${table.name}.csv`);
          setMimeType("text/csv");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, table, format, selectedCols, includeSource, onlyFiltered, filteredRows, sqlTableName]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(preview);
    setCopied(true);
    toast.success(`Copied ${format.toUpperCase()} export to clipboard`);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const handleDownload = () => {
    downloadFile(filename || `${table.name}.${format}`, preview, mimeType);
    toast.success(`Exported ${filename || table.name}`);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-620">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-8 text-base">
            <FileSpreadsheet className="size-16 text-action" />
            Export "{table.name}"
          </DialogTitle>
          <DialogDescription>
            Choose export format, columns, and optional request capture metadata.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-12 py-4 max-h-[65vh] overflow-y-auto pr-2">
          <div className="flex flex-wrap gap-6">
            {FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFormat(f.id)}
                className={`inline-flex h-28 items-center gap-5 rounded-md border px-10 text-caption font-medium transition-colors cursor-pointer ${
                  format === f.id
                    ? "border-primary bg-primary/10 text-primary font-semibold"
                    : "border-line bg-canvas text-secondary hover:bg-subtle hover:text-primary"
                }`}
              >
                <span>{f.label}</span>
                <span className="font-mono text-[10px] opacity-70">{f.ext}</span>
              </button>
            ))}
          </div>

          {format === "sql" && (
            <div className="flex flex-col gap-4">
              <label className="text-caption font-medium text-primary">Target SQL Table Name</label>
              <Input
                value={sqlTableName}
                onChange={(e) => setSqlTableName(e.target.value)}
                className="h-32 font-mono text-caption"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
            <div className="flex items-center justify-between rounded-md border border-line bg-subtle/40 px-10 py-6">
              <span className="text-caption text-primary">Include capture metadata & timestamps</span>
              <Switch checked={includeSource} onCheckedChange={setIncludeSource} />
            </div>
            {filteredRows && filteredRows.length !== table.rows.length && (
              <div className="flex items-center justify-between rounded-md border border-line bg-subtle/40 px-10 py-6">
                <span className="text-caption text-primary">
                  Only filtered rows ({filteredRows.length}/{table.rows.length})
                </span>
                <Switch checked={onlyFiltered} onCheckedChange={setOnlyFiltered} />
              </div>
            )}
          </div>

          <div className="flex flex-col gap-6">
            <span className="text-caption font-semibold text-secondary uppercase tracking-wider">
              Columns ({selectedCols.length}/{table.columns.length})
            </span>
            <div className="flex flex-wrap gap-6">
              {table.columns.map((col) => {
                const checked = selectedCols.includes(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() =>
                      setSelectedCols((prev) =>
                        checked ? prev.filter((id) => id !== col.id) : [...prev, col.id],
                      )
                    }
                    className={`inline-flex h-24 items-center gap-4 rounded border px-8 text-[11px] transition-colors cursor-pointer ${
                      checked
                        ? "border-primary/40 bg-subtle text-primary font-medium"
                        : "border-line bg-canvas text-secondary opacity-70 hover:opacity-100"
                    }`}
                  >
                    <span>{col.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <span className="text-caption font-semibold text-secondary uppercase tracking-wider">
              Preview {loading ? "(generating…)" : ""}
            </span>
            <pre className="max-h-180 overflow-auto rounded-md border border-line bg-subtle/40 p-10 font-mono text-[11px] text-primary whitespace-pre">
              {preview || "(No rows)"}
            </pre>
          </div>
        </div>

        <DialogFooter className="gap-6">
          <Button type="button" variant="outline" onClick={() => void handleCopy()} disabled={!preview}>
            {copied ? <Check className="size-13 text-emerald-500" /> : <Copy className="size-13" />}
            Copy
          </Button>
          <Button type="button" onClick={handleDownload} disabled={!preview}>
            <Download className="size-13" />
            Download {filename}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
