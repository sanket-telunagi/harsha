import type { TableColumn, TableFilter, TableRow, TableSort } from "../types";

const NUMERIC_COLLATOR = new Intl.Collator(undefined, { numeric: true });

export function processTableRows(
  rows: TableRow[],
  columns: TableColumn[],
  searchQuery: string,
  filters: TableFilter[],
  sorts: TableSort[],
): TableRow[] {
  let result = rows;

  if (searchQuery.trim()) {
    const q = searchQuery.toLowerCase();
    result = result.filter(
      (r) =>
        (r.notes && r.notes.toLowerCase().includes(q)) ||
        Object.values(r.cells).some((val) => {
          if (val === null || val === undefined) return false;
          if (Array.isArray(val)) return val.some((v) => String(v).toLowerCase().includes(q));
          if (typeof val === "object") return JSON.stringify(val).toLowerCase().includes(q);
          return String(val).toLowerCase().includes(q);
        }),
    );
  }

  for (const flt of filters) {
    if (!flt.columnId) continue;
    const targetVal = flt.value.toLowerCase().trim();

    result = result.filter((r) => {
      const cell = r.cells[flt.columnId];
      switch (flt.operator) {
        case "equals":
          return String(cell ?? "").toLowerCase() === targetVal;
        case "notEquals":
          return String(cell ?? "").toLowerCase() !== targetVal;
        case "contains":
          return String(cell ?? "")
            .toLowerCase()
            .includes(targetVal);
        case "notContains":
          return !String(cell ?? "")
            .toLowerCase()
            .includes(targetVal);
        case "greaterThan": {
          const nCell = Number(cell);
          const nTarget = Number(flt.value);
          if (!Number.isNaN(nCell) && !Number.isNaN(nTarget)) return nCell > nTarget;
          return String(cell ?? "") > flt.value;
        }
        case "lessThan": {
          const nCell = Number(cell);
          const nTarget = Number(flt.value);
          if (!Number.isNaN(nCell) && !Number.isNaN(nTarget)) return nCell < nTarget;
          return String(cell ?? "") < flt.value;
        }
        case "isChecked":
          return Boolean(cell) === true;
        case "isUnchecked":
          return Boolean(cell) === false;
        case "hasTag":
          return (
            Array.isArray(cell) &&
            cell.some((tag) => String(tag).toLowerCase().includes(targetVal))
          );
        case "isEmpty":
          return (
            cell === null ||
            cell === undefined ||
            cell === "" ||
            (Array.isArray(cell) && cell.length === 0)
          );
        case "isNotEmpty":
          return (
            cell !== null &&
            cell !== undefined &&
            cell !== "" &&
            (!Array.isArray(cell) || cell.length > 0)
          );
        default:
          return true;
      }
    });
  }

  if (sorts.length > 0) {
    const colById = new Map(columns.map((c) => [c.id, c]));
    const resolvedSorts = sorts.map((s) => ({
      columnId: s.columnId,
      direction: s.direction,
      type: colById.get(s.columnId)?.type,
    }));

    result = [...result].sort((a, b) => {
      for (const sort of resolvedSorts) {
        const valA = a.cells[sort.columnId];
        const valB = b.cells[sort.columnId];

        if (valA === valB) continue;
        if (valA === null || valA === undefined || valA === "") return 1;
        if (valB === null || valB === undefined || valB === "") return -1;

        let cmp = 0;
        if (sort.type === "number" || sort.type === "rating" || sort.type === "progress") {
          cmp = Number(valA) - Number(valB);
        } else if (sort.type === "checkbox") {
          cmp = (valA ? 1 : 0) - (valB ? 1 : 0);
        } else {
          cmp = NUMERIC_COLLATOR.compare(String(valA), String(valB));
        }

        if (cmp !== 0) return sort.direction === "asc" ? cmp : -cmp;
      }
      return 0;
    });
  } else if (result.length > 1) {
    result = [...result].sort((a, b) =>
      b.createdAt > a.createdAt ? 1 : b.createdAt < a.createdAt ? -1 : 0,
    );
  }

  return result;
}

export interface RowGroup {
  key: string;
  label: string;
  color?: string;
  groupKind?: string;
  rows: TableRow[];
}

export function groupRowsByColumn(rows: TableRow[], column: TableColumn | undefined): RowGroup[] {
  if (!column) {
    return [{ key: "__all", label: "All rows", color: "gray", rows }];
  }

  if (column.type === "checkbox") {
    const checked = rows.filter((r) => Boolean(r.cells[column.id]));
    const unchecked = rows.filter((r) => !r.cells[column.id]);
    return [
      { key: "false", label: "Unchecked", color: "gray", rows: unchecked },
      { key: "true", label: "Checked", color: "emerald", rows: checked },
    ];
  }

  const buckets = new Map<string, RowGroup>();

  for (const opt of column.options ?? []) {
    buckets.set(opt.label, {
      key: opt.label,
      label: opt.label,
      color: opt.color,
      groupKind: opt.group,
      rows: [],
    });
  }

  const noStatusKey = "__empty__";
  const noStatusRows: TableRow[] = [];

  for (const row of rows) {
    const raw = row.cells[column.id];
    if (Array.isArray(raw)) {
      if (raw.length === 0) {
        noStatusRows.push(row);
      } else {
        for (const tag of raw) {
          const label = String(tag);
          const existing = buckets.get(label);
          if (existing) {
            existing.rows.push(row);
          } else {
            buckets.set(label, { key: label, label, rows: [row] });
          }
        }
      }
    } else {
      const label = raw === null || raw === undefined ? "" : String(raw).trim();
      if (!label) {
        noStatusRows.push(row);
      } else {
        const existing = buckets.get(label);
        if (existing) {
          existing.rows.push(row);
        } else {
          buckets.set(label, { key: label, label, rows: [row] });
        }
      }
    }
  }

  const groups = Array.from(buckets.values());
  if (noStatusRows.length > 0 || groups.length === 0) {
    groups.push({
      key: noStatusKey,
      label: `No ${column.name}`,
      color: "gray",
      rows: noStatusRows,
    });
  }
  return groups;
}
