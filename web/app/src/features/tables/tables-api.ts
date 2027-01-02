import { del, get, patch, post, put } from "@/api/client";
import { notifyServerChange } from "@/api/live-sync";
import type {
  PageFontStyle,
  TableColumn,
  TableRow,
  TableView,
  TeamAccess,
  UserTable,
  Visibility,
} from "./types";

export type SchemaMode = "auto_evolve" | "strict";
export type TableExportFormat = "csv" | "json" | "ndjson" | "sql" | "markdown";

export interface ServerTableRowSpec {
  id: string;
  cells: Record<string, unknown>;
  source: Record<string, unknown>;
  meta?: Record<string, unknown>;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface ServerTableSpec {
  id: string;
  owner_user_id: string;
  team_id?: string | null;
  visibility?: Visibility;
  team_access?: TeamAccess;
  name: string;
  description: string;
  primary_key_column: string | null;
  schema_mode: SchemaMode;
  columns: TableColumn[];
  rows: ServerTableRowSpec[];
  row_count?: number;
  views: TableView[];
  active_view_id: string;
  metadata: Record<string, unknown>;
  created_at: number;
  updated_at: number;
}

export interface CaptureRecordsInput {
  table: string;
  records: Record<string, unknown>[];
  upsert_by?: string | null;
  create_if_missing?: boolean;
  auto_add_columns?: boolean;
  source?: Record<string, unknown>;
  notes?: string;
}

export interface CaptureRecordsResponse {
  table_id: string;
  table_name: string;
  inserted: number;
  updated: number;
  total_rows: number;
  added_columns: string[];
  row_ids: string[];
}

export interface ExportTableInput {
  format: TableExportFormat | string;
  column_ids?: string[] | null;
  row_ids?: string[] | null;
  include_source?: boolean;
  sql_table_name?: string | null;
}

export interface ExportTableResponse {
  filename: string;
  mime_type: string;
  content: string;
  row_count: number;
}

export interface TableRowsPageResponse {
  table_id: string;
  total_rows: number;
  limit: number;
  offset: number;
  rows: ServerTableRowSpec[];
}

export interface TableRowsQuery {
  limit?: number;
  offset?: number;
  search?: string;
  sortCol?: string;
  sortDir?: "asc" | "desc";
}

interface RowExtraMeta {
  icon?: string;
  cover?: string;
  blocks?: unknown[];
}

export function fromServerRow(
  r: ServerTableRowSpec,
  rowExtras?: Record<string, RowExtraMeta>,
): TableRow {
  const rowMeta = (r.meta ?? undefined) as RowExtraMeta | undefined;
  const extra = rowExtras?.[r.id];
  const sourceMeta = (r.source?.notion as RowExtraMeta | undefined) ?? undefined;
  return {
    id: r.id,
    cells: r.cells as TableRow["cells"],
    notes: r.notes || undefined,
    icon: rowMeta?.icon ?? extra?.icon ?? sourceMeta?.icon,
    cover: rowMeta?.cover ?? extra?.cover ?? sourceMeta?.cover,
    blocks: rowMeta?.blocks ?? extra?.blocks ?? sourceMeta?.blocks,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function fromServerTable(
  s: ServerTableSpec,
  options?: { rowsLoaded?: boolean },
): UserTable {
  const meta = (s.metadata ?? {}) as {
    icon?: string;
    cover?: string;
    fontStyle?: PageFontStyle;
    smallText?: boolean;
    fullWidth?: boolean;
    locked?: boolean;
    blocks?: unknown[];
    isFavorite?: boolean;
    rowExtras?: Record<string, RowExtraMeta>;
  };
  const rowExtras = meta.rowExtras ?? {};

  const rows: TableRow[] = s.rows.map((r) => fromServerRow(r, rowExtras));

  return {
    id: s.id,
    name: s.name,
    description: s.description || undefined,
    teamId: s.team_id ?? null,
    visibility: s.visibility ?? "private",
    teamAccess: s.team_access ?? "none",
    primaryKeyColumn: s.primary_key_column,
    schemaMode: s.schema_mode,
    icon: meta.icon,
    cover: meta.cover,
    fontStyle: meta.fontStyle,
    smallText: meta.smallText,
    fullWidth: meta.fullWidth,
    locked: meta.locked,
    blocks: meta.blocks,
    isFavorite: meta.isFavorite,
    createdAt: new Date(s.created_at).toISOString(),
    updatedAt: new Date(s.updated_at).toISOString(),
    columns: s.columns,
    rows,
    rowCount: s.row_count ?? rows.length,
    rowsLoaded:
      options?.rowsLoaded ??
      (s.row_count === undefined || s.row_count === 0 || rows.length > 0),
    views: s.views,
    activeViewId: s.active_view_id,
  };
}

export function toServerTablePayload(t: UserTable) {
  const rowExtras: Record<string, RowExtraMeta> = {};
  for (const r of t.rows) {
    if (r.icon || r.cover || (r.blocks && r.blocks.length > 0)) {
      rowExtras[r.id] = {
        ...(r.icon ? { icon: r.icon } : {}),
        ...(r.cover ? { cover: r.cover } : {}),
        ...(r.blocks && r.blocks.length > 0 ? { blocks: r.blocks } : {}),
      };
    }
  }

  return {
    id: t.id,
    name: t.name,
    description: t.description ?? "",
    visibility: t.visibility ?? null,
    team_access: t.teamAccess ?? null,
    primary_key_column: t.primaryKeyColumn ?? null,
    schema_mode: t.schemaMode ?? "auto_evolve",
    columns: t.columns.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      width: c.width ?? null,
      options: c.options ?? [],
      config: c.config ?? {},
    })),
    rows: t.rows.map((r) => ({
      id: r.id,
      cells: r.cells,
      source: {},
      notes: r.notes ?? "",
      created_at: r.createdAt,
      updated_at: r.updatedAt,
    })),
    views: t.views,
    active_view_id: t.activeViewId,
    metadata: {
      ...(t.icon ? { icon: t.icon } : {}),
      ...(t.cover ? { cover: t.cover } : {}),
      ...(t.fontStyle ? { fontStyle: t.fontStyle } : {}),
      ...(t.smallText !== undefined ? { smallText: t.smallText } : {}),
      ...(t.fullWidth !== undefined ? { fullWidth: t.fullWidth } : {}),
      ...(t.locked !== undefined ? { locked: t.locked } : {}),
      ...(t.blocks && t.blocks.length > 0 ? { blocks: t.blocks } : {}),
      ...(t.isFavorite !== undefined ? { isFavorite: t.isFavorite } : {}),
      rowExtras,
    },
  };
}

export function toServerTableMetaPayload(t: UserTable) {
  const full = toServerTablePayload(t);
  const { rows: _rows, id: _id, ...metaOnly } = full;
  return metaOnly;
}

export const tablesApi = {
  list: (options?: { includeRows?: boolean }) =>
    get<ServerTableSpec[]>(
      options?.includeRows === false ? "/api/tables?include_rows=false" : "/api/tables",
    ),
  get: (tableRef: string, options?: { includeRows?: boolean }) =>
    get<ServerTableSpec>(
      `/api/tables/${encodeURIComponent(tableRef)}${
        options?.includeRows === false ? "?include_rows=false" : ""
      }`,
    ),
  getRows: (tableRef: string, query: TableRowsQuery = {}) => {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    if (query.search) params.set("search", query.search);
    if (query.sortCol) params.set("sort_col", query.sortCol);
    if (query.sortDir) params.set("sort_dir", query.sortDir);
    const qs = params.toString();
    return get<TableRowsPageResponse>(
      `/api/tables/${encodeURIComponent(tableRef)}/rows${qs ? `?${qs}` : ""}`,
    );
  },
  createRow: (tableRef: string, row: TableRow) =>
    post<ServerTableRowSpec>(`/api/tables/${encodeURIComponent(tableRef)}/rows`, {
      id: row.id,
      cells: row.cells,
      source: {},
      notes: row.notes ?? "",
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    }),
  updateRow: (
    tableRef: string,
    rowId: string,
    input: {
      cells?: Record<string, unknown>;
      notes?: string;
      meta?: Record<string, unknown>;
    },
  ) =>
    patch<ServerTableRowSpec>(
      `/api/tables/${encodeURIComponent(tableRef)}/rows/${encodeURIComponent(rowId)}`,
      {
        cells: input.cells ?? {},
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.meta !== undefined ? { meta: input.meta } : {}),
      },
    ),
  addColumn: (tableRef: string, column: TableColumn) =>
    post<ServerTableSpec>(`/api/tables/${encodeURIComponent(tableRef)}/columns`, {
      id: column.id,
      name: column.name,
      type: column.type,
      width: column.width ?? null,
      options: column.options ?? [],
      config: column.config ?? {},
    }),
  patchColumn: (tableRef: string, colId: string, patchData: Partial<TableColumn>) =>
    patch<TableColumn>(
      `/api/tables/${encodeURIComponent(tableRef)}/columns/${encodeURIComponent(colId)}`,
      patchData,
    ),
  deleteColumn: (tableRef: string, colId: string) =>
    del<void>(
      `/api/tables/${encodeURIComponent(tableRef)}/columns/${encodeURIComponent(colId)}`,
    ),
  reorderColumns: (tableRef: string, columnIds: string[]) =>
    put<TableColumn[]>(
      `/api/tables/${encodeURIComponent(tableRef)}/columns/order`,
      { column_ids: columnIds },
    ),
  patchView: (tableRef: string, viewId: string, patchData: Partial<TableView>) =>
    patch<TableView>(
      `/api/tables/${encodeURIComponent(tableRef)}/views/${encodeURIComponent(viewId)}`,
      { patch: patchData },
    ),
  deleteRows: (tableRef: string, rowIds: string[]) =>
    post<{ deleted: number }>(
      `/api/tables/${encodeURIComponent(tableRef)}/rows/delete`,
      { row_ids: rowIds },
    ),
  updateMeta: (tableRef: string, table: UserTable) =>
    patch<ServerTableSpec>(
      `/api/tables/${encodeURIComponent(tableRef)}/meta`,
      toServerTableMetaPayload(table),
    ),
  upsert: (table: UserTable) => post<ServerTableSpec>("/api/tables", toServerTablePayload(table)),
  capture: async (input: CaptureRecordsInput) => {
    const result = await post<CaptureRecordsResponse>("/api/tables/capture", input);
    notifyServerChange(["tables"]);
    return result;
  },
  export: (tableRef: string, input: ExportTableInput) =>
    post<ExportTableResponse>(`/api/tables/${encodeURIComponent(tableRef)}/export`, input),
  delete: (tableId: string) => del<void>(`/api/tables/${encodeURIComponent(tableId)}`),
};
