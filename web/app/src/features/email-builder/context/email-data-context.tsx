import { createContext, useContext } from "react";
import type { ServerTableSpec } from "@/features/tables/tables-api";

export interface EmailBuilderDataContextValue {
  tables: ServerTableSpec[];
  activeTableRef: string;
  tablesLoading: boolean;
  refreshTables: () => Promise<void>;
}

export const EmailBuilderDataContext = createContext<EmailBuilderDataContextValue>({
  tables: [],
  activeTableRef: "",
  tablesLoading: false,
  refreshTables: async () => {},
});

export function useEmailBuilderData() {
  return useContext(EmailBuilderDataContext);
}

export function resolveTableByRef(
  tables: ServerTableSpec[],
  ref: string | undefined,
): ServerTableSpec | undefined {
  const trimmed = (ref ?? "").trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  return tables.find((t) => t.id === trimmed || t.name.toLowerCase() === lower);
}

export function normalizeTableRows(table: ServerTableSpec | undefined): Record<string, unknown>[] {
  if (!table) return [];
  const colMap = new Map(table.columns.map((c) => [c.id, c.name]));
  return table.rows.map((row) => {
    const out: Record<string, unknown> = { ...row.cells };
    for (const [colId, colName] of colMap.entries()) {
      if (colId in row.cells) {
        out[colName] = row.cells[colId];
      }
    }
    return out;
  });
}
