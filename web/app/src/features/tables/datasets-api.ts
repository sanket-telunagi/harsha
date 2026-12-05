import { del, get, put } from "@/api/client";
import type { GeneratedDataset, GeneratedDatasetSummary } from "./types";

interface ServerDatasetSummary {
  id: string;
  name: string;
  description: string;
  source_kind: GeneratedDataset["sourceKind"];
  source_run_id: string;
  source_link?: string | null;
  status: GeneratedDataset["status"];
  produced_at: string;
  produced_by: string;
  environment: string;
  row_count: number;
  column_count: number;
  size_bytes: number;
  is_snapshot: boolean;
}

interface ServerDataset extends ServerDatasetSummary {
  columns: GeneratedDataset["columns"];
  rows: GeneratedDataset["rows"];
}

export function fromServerDatasetSummary(dataset: ServerDatasetSummary): GeneratedDatasetSummary {
  return {
    id: dataset.id,
    name: dataset.name,
    description: dataset.description,
    sourceKind: dataset.source_kind,
    sourceRunId: dataset.source_run_id,
    sourceLink: dataset.source_link ?? undefined,
    status: dataset.status,
    producedAt: dataset.produced_at,
    producedBy: dataset.produced_by,
    environment: dataset.environment,
    rowCount: dataset.row_count,
    columnCount: dataset.column_count,
    sizeBytes: dataset.size_bytes,
    isSnapshot: dataset.is_snapshot,
  };
}

function fromServerDataset(dataset: ServerDataset): GeneratedDataset {
  return {
    ...fromServerDatasetSummary(dataset),
    columns: dataset.columns,
    rows: dataset.rows,
  };
}

function toServerDataset(dataset: GeneratedDataset) {
  return {
    id: dataset.id,
    name: dataset.name,
    description: dataset.description ?? "",
    source_kind: dataset.sourceKind,
    source_run_id: dataset.sourceRunId,
    source_link: dataset.sourceLink ?? null,
    status: dataset.status,
    produced_at: dataset.producedAt,
    produced_by: dataset.producedBy,
    environment: dataset.environment,
    row_count: dataset.rowCount,
    column_count: dataset.columns.length,
    size_bytes: dataset.sizeBytes,
    is_snapshot: dataset.isSnapshot ?? false,
    columns: dataset.columns,
    rows: dataset.rows,
  };
}

export const datasetsApi = {
  list: async () =>
    (await get<ServerDatasetSummary[]>("/api/datasets")).map(fromServerDatasetSummary),
  get: async (id: string) =>
    fromServerDataset(await get<ServerDataset>(`/api/datasets/${encodeURIComponent(id)}`)),
  upsert: (dataset: GeneratedDataset) =>
    put<ServerDatasetSummary>("/api/datasets", toServerDataset(dataset)),
  delete: (id: string) => del<void>(`/api/datasets/${encodeURIComponent(id)}`),
};
