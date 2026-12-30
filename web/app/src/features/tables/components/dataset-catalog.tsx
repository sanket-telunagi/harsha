import {
  Calendar as IconCalendar,
  Check as IconCheck,
  Database as IconDatabase,
  ExternalLink as IconExternalLink,
  Flame as IconFlame,
  Lock as IconLock,
  Search as IconSearch,
  Server as IconServer,
  Sparkles as IconSparkles,
  Table as IconTable,
} from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { DatasetSourceKind, GeneratedDatasetSummary } from "../types";
import { DatasetSnapshotDialog } from "./dataset-snapshot-dialog";

export interface DatasetCatalogProps {
  datasets: GeneratedDatasetSummary[];
  loading?: boolean;
  onSelectDataset: (dataset: GeneratedDatasetSummary) => void;
  onSnapshotDataset: (dataset: GeneratedDatasetSummary, newTableName: string) => void;
}

export function DatasetCatalog({
  datasets,
  loading = false,
  onSelectDataset,
  onSnapshotDataset,
}: DatasetCatalogProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [snapshotTarget, setSnapshotTarget] = useState<GeneratedDatasetSummary | null>(null);

  const filtered = datasets.filter((d) => {
    if (sourceFilter !== "all" && d.sourceKind !== sourceFilter) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      return (
        d.name.toLowerCase().includes(q) ||
        d.description?.toLowerCase().includes(q) ||
        d.sourceRunId.toLowerCase().includes(q) ||
        d.environment.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const getSourceBadgeVariant = (kind: DatasetSourceKind) => {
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
    <div className="flex flex-1 flex-col overflow-y-auto bg-canvas p-16">
      {/* Intro banner */}
      <div className="mb-16 flex flex-col gap-4 rounded-control border border-line bg-subtle/40 p-16">
        <div className="flex items-center gap-8">
          <div className="flex size-30 items-center justify-center rounded-control bg-primary text-on-action">
            <IconLock className="size-15" />
          </div>
          <div>
            <h2 className="text-label-strong font-semibold text-primary">
              Generated Datasets Catalog
            </h2>
            <p className="text-caption text-secondary">
              Immutable outputs captured from script executions, k6 load testing runs, and API
              Studio contract tests.
            </p>
          </div>
        </div>
      </div>

      {/* Catalog Search & Filter Controls */}
      <div className="mb-14 flex flex-wrap items-center justify-between gap-10">
        <div className="flex items-center gap-8">
          <div className="relative">
            <IconSearch className="pointer-events-none absolute left-10 top-1/2 size-13 -translate-y-1/2 text-secondary" />
            <input
              type="text"
              placeholder="Search datasets, runs, environments..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-32 w-260 rounded-control border border-line bg-canvas pl-28 pr-10 text-caption text-primary outline-none focus:w-320 focus:border-line-focus transition-[color,background-color,border-color,opacity,transform]"
            />
          </div>

          <div className="flex items-center gap-2 rounded-control border border-line bg-subtle/30 p-2">
            {[
              { id: "all", label: "All Sources" },
              { id: "k6-loadtest", label: "k6 Load Test" },
              { id: "api-studio", label: "API Studio" },
            ].map((tab) => (
              <Button
                key={tab.id}
                variant={sourceFilter === tab.id ? "secondary" : "ghost"}
                size="xs"
                onClick={() => setSourceFilter(tab.id)}
                className={sourceFilter === tab.id ? "shadow-xs font-semibold" : "text-secondary"}
              >
                {tab.label}
              </Button>
            ))}
          </div>
        </div>

        <span className="text-caption text-secondary">
          {filtered.length} dataset{filtered.length === 1 ? "" : "s"} available
        </span>
      </div>

      {/* Datasets Cards Grid */}
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
        {filtered.map((d) => (
          <div
            key={d.id}
            className="flex flex-col justify-between rounded-lg border border-line bg-canvas p-16 transition-colors hover:border-line-strong"
          >
            <div>
              <div className="flex items-start justify-between gap-8">
                <div>
                  <div className="flex items-center gap-6">
                    <h3 className="font-semibold text-label-strong text-primary">{d.name}</h3>
                    <Badge variant={getSourceBadgeVariant(d.sourceKind)}>{d.sourceKind}</Badge>
                  </div>
                  {d.description && (
                    <p className="mt-4 text-caption text-secondary line-clamp-2">{d.description}</p>
                  )}
                </div>
              </div>

              {/* Provenance details */}
              <div className="mt-12 grid grid-cols-2 gap-8 rounded-control border border-line/60 bg-subtle/20 p-8 text-caption text-secondary">
                <div className="flex items-center gap-4">
                  <IconFlame className="size-13 text-secondary" />
                  <span className="truncate">Run:</span>
                  {d.sourceLink ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void navigate({ to: d.sourceLink! });
                      }}
                      className="inline-flex items-center gap-2 font-mono font-medium text-action hover:underline truncate cursor-pointer"
                    >
                      <span className="truncate">{d.sourceRunId}</span>
                      <IconExternalLink className="size-10" />
                    </button>
                  ) : (
                    <span className="font-mono text-primary truncate">{d.sourceRunId}</span>
                  )}
                </div>

                <div className="flex items-center gap-4">
                  <IconServer className="size-13 text-secondary" />
                  <span className="truncate">Env:</span>
                  <span className="font-medium text-primary truncate">{d.environment}</span>
                </div>

                <div className="flex items-center gap-4">
                  <IconDatabase className="size-13 text-secondary" />
                  <span>Size:</span>
                  <span className="font-medium text-primary">
                    {d.rowCount} rows ({(d.sizeBytes / 1024).toFixed(1)} KB)
                  </span>
                </div>

                <div className="flex items-center gap-4">
                  <IconCalendar className="size-13 text-secondary" />
                  <span>Captured:</span>
                  <span className="truncate">{new Date(d.producedAt).toLocaleDateString()}</span>
                </div>
              </div>
            </div>

            {/* Bottom Actions */}
            <div className="mt-14 flex items-center justify-between border-t border-line/60 pt-10">
              <div className="flex items-center gap-4 text-eyebrow text-emerald-600 dark:text-emerald-400 font-medium">
                <IconCheck className="size-12" />
                <span className="capitalize">{d.status} artifact</span>
              </div>

              <div className="flex items-center gap-6">
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => setSnapshotTarget(d)}
                  title="Make an editable copy of this dataset"
                >
                  <IconSparkles data-icon="inline-start" /> Clone to Table
                </Button>

                <Button size="xs" onClick={() => onSelectDataset(d)}>
                  <IconTable data-icon="inline-start" /> Inspect Data
                </Button>
              </div>
            </div>
          </div>
        ))}

        {loading && (
          <div className="col-span-2 py-32 text-center text-secondary">Loading datasets…</div>
        )}
        {!loading && filtered.length === 0 && (
          <div className="col-span-2 py-32 text-center text-secondary">
            No datasets match your search or filter.
          </div>
        )}
      </div>

      <DatasetSnapshotDialog
        open={Boolean(snapshotTarget)}
        onOpenChange={(open) => !open && setSnapshotTarget(null)}
        dataset={snapshotTarget}
        onSnapshot={(tableName) => {
          if (snapshotTarget) {
            onSnapshotDataset(snapshotTarget, tableName);
          }
        }}
      />
    </div>
  );
}
