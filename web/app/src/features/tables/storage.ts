import { INITIAL_DATASETS, INITIAL_TABLES } from "./mock-data";
import type { GeneratedDataset, TableColumn, TableRow, UserTable } from "./types";

const TABLES_KEY = "tester_user_tables_v2";
const DATASETS_KEY = "tester_generated_datasets_v2";
const ACTIVE_TABLE_KEY = "tester_active_table_id_v2";

if (typeof window !== "undefined") {
  try {
    localStorage.removeItem("tester_user_tables_v1");
    localStorage.removeItem("tester_generated_datasets_v1");
    localStorage.removeItem("tester_active_table_id_v1");
  } catch {
    // ignore
  }
}

export function getStoredTables(): UserTable[] {
  if (typeof window === "undefined") return INITIAL_TABLES;
  try {
    const raw = localStorage.getItem(TABLES_KEY);
    if (!raw) {
      localStorage.setItem(TABLES_KEY, JSON.stringify(INITIAL_TABLES));
      return INITIAL_TABLES;
    }
    return JSON.parse(raw) as UserTable[];
  } catch {
    return INITIAL_TABLES;
  }
}

export function saveStoredTables(tables: UserTable[]): void {
  if (typeof window === "undefined") return;
  try {
    // Avoid blocking the main thread or exceeding 5MB localStorage quota with huge row snapshots
    const compact = tables.map((t) =>
      t.rows.length > 250
        ? { ...t, rows: [], rowCount: t.rowCount ?? t.rows.length, rowsLoaded: false }
        : t,
    );
    localStorage.setItem(TABLES_KEY, JSON.stringify(compact));
  } catch (err) {
    console.error("Failed to persist tables to localStorage", err);
  }
}

export function getActiveTableId(tables: UserTable[]): string {
  if (typeof window === "undefined") return tables[0]?.id ?? "";
  try {
    const active = localStorage.getItem(ACTIVE_TABLE_KEY);
    if (active && tables.some((t) => t.id === active)) {
      return active;
    }
  } catch {
    // fallback
  }
  const fallback = tables[0]?.id ?? "";
  if (fallback) {
    localStorage.setItem(ACTIVE_TABLE_KEY, fallback);
  }
  return fallback;
}

export function setActiveTableId(id: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ACTIVE_TABLE_KEY, id);
  } catch {
    // ignore
  }
}

export function getStoredDatasets(): GeneratedDataset[] {
  if (typeof window === "undefined") return INITIAL_DATASETS;
  try {
    const raw = localStorage.getItem(DATASETS_KEY);
    if (!raw) {
      localStorage.setItem(DATASETS_KEY, JSON.stringify(INITIAL_DATASETS));
      return INITIAL_DATASETS;
    }
    return JSON.parse(raw) as GeneratedDataset[];
  } catch {
    return INITIAL_DATASETS;
  }
}

export function saveStoredDatasets(datasets: GeneratedDataset[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(DATASETS_KEY, JSON.stringify(datasets));
  } catch (err) {
    console.error("Failed to persist datasets to localStorage", err);
  }
}

export function createBlankTable(name: string, description?: string): UserTable {
  const id = `tbl_${Date.now()}`;
  const now = new Date().toISOString();
  const defaultCols: TableColumn[] = [
    { id: "col_title", name: "Name", type: "text", width: 260 },
    {
      id: "col_status",
      name: "Status",
      type: "status",
      width: 150,
      options: [
        { id: "opt_todo", label: "Not started", color: "gray", group: "todo" },
        { id: "opt_in_prog", label: "In progress", color: "blue", group: "in_progress" },
        { id: "opt_done", label: "Done", color: "green", group: "complete" },
      ],
    },
    {
      id: "col_tags",
      name: "Tags",
      type: "multiSelect",
      width: 210,
      options: [
        { id: "tag_core", label: "Core", color: "purple" },
        { id: "tag_api", label: "API", color: "cyan" },
      ],
    },
    { id: "col_active", name: "Verified", type: "checkbox", width: 96 },
    { id: "col_date", name: "Due Date", type: "date", width: 150 },
  ];

  return {
    id,
    name,
    description: description ?? "",
    icon: "📋",
    createdAt: now,
    updatedAt: now,
    columns: defaultCols,
    rows: [],
    views: [
      {
        id: "view_table",
        name: "All Items",
        type: "table",
        filters: [],
        sorts: [],
        hiddenColumnIds: [],
        wrapCells: true,
        verticalLines: true,
      },
      {
        id: "view_board",
        name: "Board",
        type: "board",
        filters: [],
        sorts: [],
        hiddenColumnIds: [],
        groupByColumnId: "col_status",
      },
      {
        id: "view_calendar",
        name: "Calendar",
        type: "calendar",
        filters: [],
        sorts: [],
        hiddenColumnIds: [],
        dateColumnId: "col_date",
      },
    ],
    activeViewId: "view_table",
  };
}

export function snapshotDatasetToTable(
  dataset: GeneratedDataset,
  newTableName?: string,
): UserTable {
  const id = `tbl_snapshot_${Date.now()}`;
  const now = new Date().toISOString();

  return {
    id,
    name: newTableName || `Snapshot: ${dataset.name}`,
    description: `Exported snapshot of run artifact ${dataset.sourceRunId} (${dataset.environment}) on ${new Date().toLocaleDateString()}`,
    icon: "📊",
    cover: "ocean",
    isFavorite: false,
    createdAt: now,
    updatedAt: now,
    columns: dataset.columns.map((c) => ({ ...c })),
    rows: dataset.rows.map((r, i) => ({
      ...r,
      id: `snap_row_${Date.now()}_${i}`,
      createdAt: now,
      updatedAt: now,
    })),
    views: [
      {
        id: "view_default",
        name: "All Records",
        type: "table",
        filters: [],
        sorts: [],
        hiddenColumnIds: [],
      },
    ],
    activeViewId: "view_default",
  };
}

export function exportTableToCsv(columns: TableColumn[], rows: TableRow[]): string {
  const headers = columns.map((c) => `"${c.name.replace(/"/g, '""')}"`).join(",");
  const dataRows = rows.map((r) => {
    return columns
      .map((c) => {
        const val = r.cells[c.id];
        if (val === null || val === undefined) return '""';
        if (Array.isArray(val)) {
          return `"${val.join(", ").replace(/"/g, '""')}"`;
        }
        if (typeof val === "object") {
          return `"${JSON.stringify(val).replace(/"/g, '""')}"`;
        }
        return `"${String(val).replace(/"/g, '""')}"`;
      })
      .join(",");
  });

  return [headers, ...dataRows].join("\n");
}

export function exportTableToJson(columns: TableColumn[], rows: TableRow[]): string {
  const result = rows.map((r) => {
    const rowObj: Record<string, unknown> = {};
    for (const c of columns) {
      rowObj[c.name] = r.cells[c.id] ?? null;
    }
    return rowObj;
  });
  return JSON.stringify(result, null, 2);
}

export function exportTableToMarkdown(columns: TableColumn[], rows: TableRow[]): string {
  const header = `| ${columns.map((c) => c.name.replace(/\|/g, "\\|")).join(" | ")} |`;
  const sep = `| ${columns.map(() => "---").join(" | ")} |`;
  const lines = rows.map((r) => {
    const cells = columns.map((c) => {
      const val = r.cells[c.id];
      if (val === null || val === undefined) return "";
      if (Array.isArray(val)) return val.join(", ").replace(/\|/g, "\\|");
      if (typeof val === "object") return JSON.stringify(val).replace(/\|/g, "\\|");
      return String(val).replace(/\|/g, "\\|").replace(/\n/g, " ");
    });
    return `| ${cells.join(" | ")} |`;
  });
  return [header, sep, ...lines].join("\n");
}

export function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
