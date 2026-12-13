import type { ComponentConfig } from "@puckeditor/core";
import {
  normalizeTableRows,
  resolveTableByRef,
  useEmailBuilderData,
} from "../../context/email-data-context";
import type { DataTableColumnDef } from "../../types";

export type DataTableBlockProps = {
  tableRef: string;
  arrayPath: string;
  columns: DataTableColumnDef[];
  maxRows: number;
  headerBgColor: string;
  headerTextColor: string;
  borderColor: string;
  striped: boolean;
  emptyStateText: string;
};

export type KeyValueItem = {
  label: string;
  value: string;
};

export type KeyValueCardBlockProps = {
  title: string;
  backgroundColor: string;
  borderColor: string;
  items: KeyValueItem[];
};

export type RecordListBlockProps = {
  tableRef: string;
  titleField: string;
  subtitleField: string;
  badgeField: string;
  maxItems: number;
  borderColor: string;
};

const SAMPLE_PREVIEW_ROWS: Record<string, unknown>[] = [
  { order_id: "ORD-1042", status: "confirmed", amount: 149.5, customer: "Acme Corp" },
  { order_id: "ORD-1043", status: "pending", amount: 89.0, customer: "Northwind" },
  { order_id: "ORD-1044", status: "failed", amount: 240.0, customer: "Globex" },
];

function badgeColors(val: string): { bg: string; fg: string } {
  const low = val.trim().toLowerCase();
  if (
    ["ok", "pass", "passed", "success", "confirmed", "active", "paid", "done", "200"].includes(low)
  ) {
    return { bg: "#dcfce7", fg: "#166534" };
  }
  if (["warn", "warning", "pending", "queued", "running", "in_progress"].includes(low)) {
    return { bg: "#fef3c7", fg: "#92400e" };
  }
  if (["fail", "failed", "error", "declined", "cancelled", "timeout", "500"].includes(low)) {
    return { bg: "#fee2e2", fg: "#991b1b" };
  }
  return { bg: "#e2e8f0", fg: "#334155" };
}

function formatCellValue(raw: unknown, format: DataTableColumnDef["format"]) {
  if (raw === null || raw === undefined || raw === "") {
    return <span style={{ color: "#94a3b8" }}>—</span>;
  }
  const str = typeof raw === "object" ? JSON.stringify(raw) : String(raw);
  if (format === "status_pill") {
    const { bg, fg } = badgeColors(str);
    return (
      <span
        style={{
          display: "inline-block",
          padding: "2px 8px",
          backgroundColor: bg,
          color: fg,
          fontSize: "11px",
          fontWeight: 600,
          borderRadius: "999px",
        }}
      >
        {str}
      </span>
    );
  }
  if (format === "currency") {
    const num = Number(str);
    return Number.isFinite(num)
      ? `$${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : str;
  }
  if (format === "link") {
    return <span style={{ color: "#2563eb", textDecoration: "underline" }}>{str}</span>;
  }
  return str;
}

function DataTablePreview(props: DataTableBlockProps) {
  const { tables, activeTableRef } = useEmailBuilderData();
  const effectiveRef = props.tableRef?.trim() || activeTableRef;
  const matchedTable = resolveTableByRef(tables, effectiveRef);
  const realRows = normalizeTableRows(matchedTable);
  const rows = realRows.length > 0 ? realRows : SAMPLE_PREVIEW_ROWS;

  const derivedCols: DataTableColumnDef[] =
    props.columns && props.columns.length > 0
      ? props.columns
      : matchedTable && matchedTable.columns.length > 0
        ? matchedTable.columns.slice(0, 5).map((c) => ({
            key: c.name,
            label: c.name,
            align: "left" as const,
            format: c.type === "status" ? ("status_pill" as const) : ("text" as const),
          }))
        : [
            { key: "order_id", label: "Order ID", align: "left", format: "text" },
            { key: "status", label: "Status", align: "left", format: "status_pill" },
            { key: "amount", label: "Amount", align: "right", format: "currency" },
          ];

  const borderColor = props.borderColor || "#e2e8f0";
  const headerBg = props.headerBgColor || "#f1f5f9";
  const headerFg = props.headerTextColor || "#0f172a";
  const visibleRows = rows.slice(0, Math.min(props.maxRows || 25, 8));

  return (
    <div style={{ padding: "8px 0" }}>
      <div
        style={{
          fontSize: "11px",
          color: "#64748b",
          marginBottom: "6px",
          display: "flex",
          justifyContent: "space-between",
        }}
      >
        <span>
          Source:{" "}
          <strong style={{ color: "#334155" }}>
            {matchedTable
              ? `${matchedTable.name} (${realRows.length} rows)`
              : effectiveRef
                ? `${effectiveRef} (sample preview)`
                : "Sample Data (bind a table in inspector)"}
          </strong>
        </span>
        <span>Max {props.maxRows || 25} rows</span>
      </div>
      <div style={{ width: "100%", overflowX: "auto" }}>
        <table
          cellPadding={0}
          cellSpacing={0}
          width="100%"
          style={{
            width: "100%",
            borderCollapse: "collapse",
            border: `1px solid ${borderColor}`,
            backgroundColor: "#ffffff",
          }}
        >
          <thead>
            <tr>
              {derivedCols.map((col, idx) => (
                <th
                  key={`${col.key}-${idx}`}
                  style={{
                    padding: "10px 12px",
                    backgroundColor: headerBg,
                    color: headerFg,
                    fontSize: "12px",
                    fontWeight: 700,
                    textAlign: col.align || "left",
                    borderBottom: `2px solid ${borderColor}`,
                  }}
                >
                  {col.label || col.key}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td
                  colSpan={derivedCols.length}
                  style={{
                    padding: "16px 12px",
                    textAlign: "center",
                    color: "#64748b",
                    fontSize: "13px",
                  }}
                >
                  {props.emptyStateText || "No records captured yet."}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, rIdx) => {
                const rowBg = props.striped && rIdx % 2 === 1 ? "#f8fafc" : "#ffffff";
                return (
                  <tr key={rIdx}>
                    {derivedCols.map((col, cIdx) => (
                      <td
                        key={`${col.key}-${cIdx}`}
                        style={{
                          padding: "9px 12px",
                          backgroundColor: rowBg,
                          color: "#1e293b",
                          fontSize: "13px",
                          textAlign: col.align || "left",
                          borderBottom: `1px solid ${borderColor}`,
                        }}
                      >
                        {formatCellValue(row[col.key], col.format)}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const DataTableBlock: ComponentConfig<DataTableBlockProps> = {
  label: "Collected Data Table",
  fields: {
    tableRef: { type: "text", label: "Captured Table (ID or Name)" },
    arrayPath: { type: "text", label: "Or Context Array Path (e.g. items)" },
    columns: {
      type: "array",
      label: "Columns",
      getItemSummary: (item) => item.label || item.key || "Column",
      arrayFields: {
        key: { type: "text", label: "Field Key" },
        label: { type: "text", label: "Header Label" },
        align: {
          type: "select",
          label: "Align",
          options: [
            { label: "Left", value: "left" },
            { label: "Center", value: "center" },
            { label: "Right", value: "right" },
          ],
        },
        format: {
          type: "select",
          label: "Format",
          options: [
            { label: "Text", value: "text" },
            { label: "Number", value: "number" },
            { label: "Currency ($)", value: "currency" },
            { label: "Status Pill", value: "status_pill" },
            { label: "Link", value: "link" },
            { label: "Date", value: "date" },
          ],
        },
      },
    },
    maxRows: { type: "number", label: "Max Rows in Email", min: 1, max: 100 },
    headerBgColor: { type: "text", label: "Header Background" },
    headerTextColor: { type: "text", label: "Header Text Color" },
    borderColor: { type: "text", label: "Border Color" },
    striped: {
      type: "radio",
      label: "Zebra Striping",
      options: [
        { label: "On", value: true },
        { label: "Off", value: false },
      ],
    },
    emptyStateText: { type: "text", label: "Empty State Text" },
  },
  defaultProps: {
    tableRef: "",
    arrayPath: "",
    columns: [
      { key: "order_id", label: "Order ID", align: "left", format: "text" },
      { key: "status", label: "Status", align: "left", format: "status_pill" },
      { key: "amount", label: "Amount", align: "right", format: "currency" },
    ],
    maxRows: 25,
    headerBgColor: "#f1f5f9",
    headerTextColor: "#0f172a",
    borderColor: "#e2e8f0",
    striped: true,
    emptyStateText: "No records captured yet.",
  },
  render: (props) => <DataTablePreview {...props} />,
};

export const KeyValueCardBlock: ComponentConfig<KeyValueCardBlockProps> = {
  label: "Key-Value Summary Card",
  fields: {
    title: { type: "text", label: "Card Title", contentEditable: true },
    backgroundColor: { type: "text", label: "Background Color" },
    borderColor: { type: "text", label: "Border Color" },
    items: {
      type: "array",
      label: "Fields (leave empty to auto-read first row)",
      getItemSummary: (item) => item.label || "Field",
      arrayFields: {
        label: { type: "text", label: "Label" },
        value: { type: "text", label: "Value / {{variable}}" },
      },
    },
  },
  defaultProps: {
    title: "Captured Record Details",
    backgroundColor: "#f8fafc",
    borderColor: "#e2e8f0",
    items: [
      { label: "Table", value: "{{table.name}}" },
      { label: "Total Records", value: "{{table.row_count}}" },
      { label: "Generated At", value: "{{now}}" },
    ],
  },
  render: ({ title, backgroundColor, borderColor, items }) => (
    <div style={{ width: "100%", overflowX: "auto", padding: "8px 0" }}>
      <table
        cellPadding={0}
        cellSpacing={0}
        width="100%"
        style={{
          width: "100%",
          tableLayout: "fixed",
          backgroundColor: backgroundColor || "#f8fafc",
          border: `1px solid ${borderColor || "#e2e8f0"}`,
          borderCollapse: "collapse",
        }}
      >
        <tbody>
          {title ? (
            <tr>
              <td
                colSpan={2}
                style={{
                  padding: "10px 14px",
                  fontWeight: 700,
                  fontSize: "13px",
                  color: "#0f172a",
                  borderBottom: `1px solid ${borderColor || "#e2e8f0"}`,
                }}
              >
                {title}
              </td>
            </tr>
          ) : null}
          {(items || []).map((item, idx) => (
            <tr key={idx}>
              <td
                style={{
                  padding: "8px 14px",
                  width: "38%",
                  color: "#64748b",
                  fontSize: "12px",
                  fontWeight: 600,
                  borderBottom: `1px solid ${borderColor || "#e2e8f0"}`,
                }}
              >
                {item.label}
              </td>
              <td
                style={{
                  padding: "8px 14px",
                  color: "#0f172a",
                  fontSize: "13px",
                  borderBottom: `1px solid ${borderColor || "#e2e8f0"}`,
                }}
              >
                {item.value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ),
};

function RecordListPreview(props: RecordListBlockProps) {
  const { tables, activeTableRef } = useEmailBuilderData();
  const effectiveRef = props.tableRef?.trim() || activeTableRef;
  const matched = resolveTableByRef(tables, effectiveRef);
  const realRows = normalizeTableRows(matched);
  const rows = realRows.length > 0 ? realRows : SAMPLE_PREVIEW_ROWS;
  const visible = rows.slice(0, Math.min(props.maxItems || 10, 4));
  const borderColor = props.borderColor || "#e2e8f0";

  return (
    <div style={{ padding: "6px 0" }}>
      {visible.map((row, idx) => {
        const keys = Object.keys(row);
        const titleKey = props.titleField || keys[0] || "";
        const subKey = props.subtitleField || keys[1] || "";
        const badgeKey = props.badgeField || "";
        const tVal = titleKey ? String(row[titleKey] ?? "") : `Record ${idx + 1}`;
        const sVal = subKey ? String(row[subKey] ?? "") : "";
        const bVal = badgeKey ? String(row[badgeKey] ?? "") : "";
        const badge = bVal ? badgeColors(bVal) : null;
        return (
          <div
            key={idx}
            style={{
              border: `1px solid ${borderColor}`,
              backgroundColor: "#ffffff",
              padding: "12px 14px",
              marginBottom: "8px",
            }}
          >
            <div
              style={{ fontSize: "14px", fontWeight: 700, color: "#0f172a", marginBottom: "4px" }}
            >
              {tVal}
              {badge ? (
                <span
                  style={{
                    marginLeft: "8px",
                    display: "inline-block",
                    padding: "2px 8px",
                    backgroundColor: badge.bg,
                    color: badge.fg,
                    fontSize: "11px",
                    borderRadius: "999px",
                  }}
                >
                  {bVal}
                </span>
              ) : null}
            </div>
            <div style={{ fontSize: "13px", color: "#475569" }}>{sVal}</div>
          </div>
        );
      })}
    </div>
  );
}

export const RecordListBlock: ComponentConfig<RecordListBlockProps> = {
  label: "Repeating Record Cards",
  fields: {
    tableRef: { type: "text", label: "Captured Table (ID or Name)" },
    titleField: { type: "text", label: "Card Title Column" },
    subtitleField: { type: "text", label: "Card Subtitle Column" },
    badgeField: { type: "text", label: "Status Badge Column (optional)" },
    maxItems: { type: "number", label: "Max Cards", min: 1, max: 30 },
    borderColor: { type: "text", label: "Border Color" },
  },
  defaultProps: {
    tableRef: "",
    titleField: "order_id",
    subtitleField: "customer",
    badgeField: "status",
    maxItems: 10,
    borderColor: "#e2e8f0",
  },
  render: (props) => <RecordListPreview {...props} />,
};
