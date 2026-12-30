import {
  ArrowLeft as IconArrowLeft,
  Calendar as IconCalendar,
  Check as IconCheck,
  Database as IconDatabase,
  Download as IconDownload,
  ExternalLink as IconExternalLink,
  Flame as IconFlame,
  Lock as IconLock,
  Search as IconSearch,
  Server as IconServer,
  Sparkles as IconSparkles,
} from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { downloadFile, exportTableToCsv, exportTableToJson } from "../storage";
import type { GeneratedDataset, TableSort } from "../types";
import { DatasetSnapshotDialog } from "./dataset-snapshot-dialog";
import { TableGrid } from "./table-grid";

export interface DatasetViewerProps {
  dataset: GeneratedDataset;
  onBack: () => void;
  onSnapshotToTable: (tableName: string) => void;
}

export function DatasetViewer({ dataset, onBack, onSnapshotToTable }: DatasetViewerProps) {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState("");
  const [sorts, setSorts] = useState<TableSort[]>([]);
  const [snapshotDialogOpen, setSnapshotDialogOpen] = useState(false);

  // Filter rows by search
  let processedRows = dataset.rows;
  if (searchQuery.trim()) {
    const q = searchQuery.toLowerCase();
    processedRows = processedRows.filter((r) =>
      Object.values(r.cells).some((val) => {
        if (val === null || val === undefined) return false;
        return String(val).toLowerCase().includes(q);
      }),
    );
  }

  // Sort rows if sort rule exists
  if (sorts.length > 0) {
    const { columnId, direction } = sorts[0]!;
    processedRows = [...processedRows].sort((a, b) => {
      const valA = a.cells[columnId];
      const valB = b.cells[columnId];
      if (valA === valB) return 0;
      if (valA === null || valA === undefined) return 1;
      if (valB === null || valB === undefined) return -1;
      const cmp = valA < valB ? -1 : 1;
      return direction === "asc" ? cmp : -cmp;
    });
  }

  const handleExportCsv = () => {
    const csv = exportTableToCsv(dataset.columns, dataset.rows);
    downloadFile(`${dataset.id}.csv`, csv, "text/csv");
  };

  const handleExportJson = () => {
    const json = exportTableToJson(dataset.columns, dataset.rows);
    downloadFile(`${dataset.id}.json`, json, "application/json");
  };

  const getSourceBadgeVariant = (kind: GeneratedDataset["sourceKind"]) => {
    switch (kind) {
      case "k6-loadtest":
        return "warn";
      case "api-studio":
        return "info";
      case "playwright-e2e":
        return "purple";
      case "synthetic-seed":
        return "good";
      default:
        return "secondary";
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-canvas">
      {/* Top Breadcrumb & Metadata Header */}
      <div className="flex flex-col gap-10 border-b border-line bg-canvas p-14">
        <div className="flex flex-wrap items-center justify-between gap-8">
          <div className="flex items-center gap-8">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onBack}
              title="Back to Generated Datasets Catalog"
            >
              <IconArrowLeft className="size-14" />
            </Button>
            <div>
              <div className="flex items-center gap-8">
                <h1 className="text-label-strong font-semibold text-primary">{dataset.name}</h1>
                <Badge variant={getSourceBadgeVariant(dataset.sourceKind)}>
                  {dataset.sourceKind}
                </Badge>
                <span className="inline-flex items-center gap-4 rounded-control border border-line bg-subtle/40 px-6 py-1 font-mono text-eyebrow text-secondary">
                  <IconLock className="size-11" />
                  <span>Immutable Run Artifact</span>
                </span>
              </div>
              {dataset.description && (
                <p className="mt-2 text-caption text-secondary">{dataset.description}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-6">
            <Button size="sm" onClick={() => setSnapshotDialogOpen(true)}>
              <IconSparkles data-icon="inline-start" /> Clone as Editable Table
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                className="inline-flex items-center gap-4 rounded-control border border-line bg-canvas px-8 py-6 text-caption font-medium text-secondary hover:bg-subtle hover:text-primary transition-colors cursor-pointer outline-none"
                title="Export dataset"
              >
                <IconDownload className="size-13" />
                <span>Export</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-140 p-4">
                <DropdownMenuItem onClick={handleExportCsv}>Export CSV</DropdownMenuItem>
                <DropdownMenuItem onClick={handleExportJson}>Export JSON</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Provenance and execution metadata strip */}
        <div className="flex flex-wrap items-center gap-8 rounded-control border border-line/70 bg-subtle/30 px-12 py-8 text-caption text-secondary">
          <div className="flex items-center gap-4">
            <IconFlame className="size-13 text-secondary" />
            <span>Run:</span>
            {dataset.sourceLink ? (
              <button
                type="button"
                onClick={() => void navigate({ to: dataset.sourceLink! })}
                className="inline-flex items-center gap-3 font-mono font-medium text-action hover:underline cursor-pointer"
              >
                <span>{dataset.sourceRunId}</span>
                <IconExternalLink className="size-11" />
              </button>
            ) : (
              <span className="font-mono text-primary">{dataset.sourceRunId}</span>
            )}
          </div>

          <span className="h-12 w-px bg-line" />

          <div className="flex items-center gap-4">
            <IconServer className="size-13 text-secondary" />
            <span>Env:</span>
            <span className="font-medium text-primary">{dataset.environment}</span>
          </div>

          <span className="h-12 w-px bg-line" />

          <div className="flex items-center gap-4">
            <IconCalendar className="size-13 text-secondary" />
            <span>Produced:</span>
            <span>{new Date(dataset.producedAt).toLocaleString()}</span>
          </div>

          <span className="h-12 w-px bg-line" />

          <div className="flex items-center gap-4">
            <IconDatabase className="size-13 text-secondary" />
            <span>Records:</span>
            <span className="font-semibold text-primary">{dataset.rowCount} rows</span>
            <span>({(dataset.sizeBytes / 1024).toFixed(1)} KB)</span>
          </div>

          <span className="h-12 w-px bg-line" />

          <div className="flex items-center gap-4">
            <IconCheck className="size-13 text-emerald-500" />
            <span className="capitalize text-emerald-600 dark:text-emerald-400 font-medium">
              {dataset.status}
            </span>
          </div>
        </div>
      </div>

      {/* Viewer Toolbar */}
      <div className="flex items-center justify-between border-b border-line px-14 py-8">
        <div className="relative">
          <IconSearch className="pointer-events-none absolute left-8 top-1/2 size-13 -translate-y-1/2 text-secondary" />
          <input
            type="text"
            placeholder="Search records..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-28 w-220 rounded-control border border-line bg-canvas pl-26 pr-8 text-caption text-primary outline-none focus:w-260 focus:border-line-focus transition-[color,background-color,border-color,opacity,transform]"
          />
        </div>
        <div className="text-caption text-secondary">
          Displaying {processedRows.length} of {dataset.rowCount} records
        </div>
      </div>

      {/* Read-Only Grid */}
      <TableGrid
        tableName={dataset.name}
        columns={dataset.columns}
        rows={processedRows}
        hiddenColumnIds={[]}
        sorts={sorts}
        readOnly={true}
        onSetSort={(columnId, direction) => setSorts([{ columnId, direction }])}
      />

      {/* Snapshot to Table Dialog */}
      <DatasetSnapshotDialog
        open={snapshotDialogOpen}
        onOpenChange={setSnapshotDialogOpen}
        dataset={dataset}
        onSnapshot={onSnapshotToTable}
      />
    </div>
  );
}
