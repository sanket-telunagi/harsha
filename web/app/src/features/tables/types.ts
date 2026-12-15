export type ColumnType =
  | "text"
  | "number"
  | "checkbox"
  | "date"
  | "select"
  | "multiSelect"
  | "status"
  | "sequence"
  | "url"
  | "email"
  | "rating"
  | "progress"
  | "person"
  | "json";

export type ViewLayoutType = "table" | "board" | "gallery" | "list" | "calendar" | "page";

export type PageFontStyle = "default" | "serif" | "mono";

export type PagePeekMode = "side" | "center" | "full";

export type Visibility = "private" | "team" | "public";
export type TeamAccess = "none" | "read" | "write";

export type BadgeColor =
  | "coral"
  | "marigold"
  | "butter"
  | "mint"
  | "slate"
  | "red"
  | "amber"
  | "emerald"
  | "blue"
  | "purple"
  | "rose"
  | "sky"
  | "indigo"
  | "orange"
  | "green"
  | "gray"
  | "brown"
  | "teal"
  | "cyan"
  | "violet"
  | "fuchsia"
  | "pink"
  | "lime"
  | "yellow";

export interface SelectOption {
  id: string;
  label: string;
  color?: BadgeColor | string;
  group?: "todo" | "in_progress" | "complete";
}

export interface ColumnConfig {
  sequenceName?: string;
  autoGenerate?: boolean;
  ratingMax?: number;
  progressColor?: BadgeColor | string;
  progressTarget?: number;
  numberFormat?: "number" | "currency" | "percent";
}

export interface TableColumn {
  id: string;
  name: string;
  type: ColumnType;
  width?: number;
  options?: SelectOption[];
  config?: ColumnConfig;
}

export type TableCellData =
  | string
  | number
  | boolean
  | string[]
  | Record<string, unknown>
  | null
  | undefined;

export interface TableRow {
  id: string;
  cells: Record<string, TableCellData>;
  notes?: string;
  blocks?: unknown[];
  icon?: string;
  cover?: string;
  createdAt: string;
  updatedAt: string;
}

export type FilterOperator =
  | "equals"
  | "notEquals"
  | "contains"
  | "notContains"
  | "greaterThan"
  | "lessThan"
  | "isChecked"
  | "isUnchecked"
  | "hasTag"
  | "isEmpty"
  | "isNotEmpty";

export interface TableFilter {
  id: string;
  columnId: string;
  operator: FilterOperator;
  value: string;
}

export interface TableSort {
  columnId: string;
  direction: "asc" | "desc";
}

export interface TableView {
  id: string;
  name: string;
  type?: ViewLayoutType;
  filters: TableFilter[];
  sorts: TableSort[];
  hiddenColumnIds: string[];
  calculations?: Record<string, string>;
  wrapCells?: boolean;
  verticalLines?: boolean;
  groupByColumnId?: string;
  dateColumnId?: string;
  cardSize?: "small" | "medium" | "large";
  cardCover?: "none" | "color" | "property";
  rowColorColumnId?: string;
}

export interface UserTable {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  cover?: string;
  fontStyle?: PageFontStyle;
  smallText?: boolean;
  fullWidth?: boolean;
  locked?: boolean;
  blocks?: unknown[];
  visibility?: Visibility;
  teamAccess?: TeamAccess;
  teamId?: string | null;
  primaryKeyColumn?: string | null;
  schemaMode?: "auto_evolve" | "strict";
  isFavorite?: boolean;
  createdAt: string;
  updatedAt: string;
  columns: TableColumn[];
  rows: TableRow[];
  rowCount?: number;
  rowsLoaded?: boolean;
  views: TableView[];
  activeViewId: string;
}

export type DatasetSourceKind =
  | "k6-loadtest"
  | "api-studio"
  | "playwright-e2e"
  | "sql-generator"
  | "synthetic-seed";

export type DatasetStatus = "completed" | "truncated" | "failed" | "running";

export interface GeneratedDataset {
  id: string;
  name: string;
  description?: string;
  sourceKind: DatasetSourceKind;
  sourceRunId: string;
  sourceLink?: string;
  status: DatasetStatus;
  producedAt: string;
  producedBy: string;
  environment: string;
  rowCount: number;
  sizeBytes: number;
  isSnapshot?: boolean;
  columns: TableColumn[];
  rows: TableRow[];
}

export type GeneratedDatasetSummary = Omit<GeneratedDataset, "columns" | "rows"> & {
  columnCount: number;
};
