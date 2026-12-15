import type { ComponentConfig } from "@puckeditor/core";
import {
  normalizeTableRows,
  resolveTableByRef,
  useEmailBuilderData,
} from "../../context/email-data-context";
import type { DataTableColumnDef } from "../../types";
import type { TagIcon, TagSurface, TagTone, TagVariant } from "../../utils/tag-styles";
import { resolveTagVisual } from "../../utils/tag-styles";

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

export type DirectoryTableBlockProps = {
  title: string;
  actionLabel: string;
  actionHref: string;
  tableRef: string;
  columns: DataTableColumnDef[];
  maxRows: number;
  borderColor: string;
  accentColor: string;
  emptyStateText: string;
};

const SAMPLE_PREVIEW_ROWS: Record<string, unknown>[] = [
  { order_id: "ORD-1042", status: "confirmed", amount: 149.5, customer: "Acme Corp" },
  { order_id: "ORD-1043", status: "pending", amount: 89.0, customer: "Northwind" },
  { order_id: "ORD-1044", status: "failed", amount: 240.0, customer: "Globex" },
];

const SAMPLE_DIRECTORY_ROWS: Record<string, unknown>[] = [
  {
    name: "Vernon Rolfson",
    email: "serenity@example.com",
    ip_address: "19.4.206.172",
    email_status: "Verified",
    account_status: "Active",
    registered: "January 16, 2026",
  },
  {
    name: "Marta Hill III",
    email: "jaxon@example.com",
    ip_address: "128.201.52.174",
    email_status: "Verified",
    account_status: "Active",
    registered: "June 15, 2026",
  },
  {
    name: "Tamara Ritchie",
    email: "benjamin@example.com",
    ip_address: "147.5.226.79",
    email_status: "Unverified",
    account_status: "Active",
    registered: "October 31, 2026",
  },
  {
    name: "Claudia Marquardt",
    email: "emily@example.com",
    ip_address: "38.103.24.53",
    email_status: "Verified",
    account_status: "Inactive",
    registered: "April 30, 2026",
  },
];

const AVATAR_PALETTE: Array<{ bg: string; fg: string }> = [
  { bg: "#e0e7ff", fg: "#3730a3" },
  { bg: "#dcfce7", fg: "#166534" },
  { bg: "#fce7f3", fg: "#9d174d" },
  { bg: "#fef3c7", fg: "#92400e" },
  { bg: "#e0f2fe", fg: "#075985" },
];

function initialsForName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return (parts[0] ?? "U").slice(0, 2).toUpperCase();
  return `${(parts[0] ?? "")[0] ?? ""}${(parts[parts.length - 1] ?? "")[0] ?? ""}`.toUpperCase();
}

function avatarColorFor(seed: string) {
  let sum = 0;
  for (let i = 0; i < seed.length; i += 1) sum += seed.charCodeAt(i);
  return AVATAR_PALETTE[sum % AVATAR_PALETTE.length] ?? AVATAR_PALETTE[0]!;
}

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

function formatCellValue(
  raw: unknown,
  format: DataTableColumnDef["format"],
  row?: Record<string, unknown>,
  col?: DataTableColumnDef,
  surface: TagSurface = "light",
) {
  if (format === "user_profile" && row && col) {
    const primary = raw !== null && raw !== undefined ? String(raw) : "";
    const secondary =
      col.secondaryKey && row[col.secondaryKey] != null ? String(row[col.secondaryKey]) : "";
    const avatarUrl = col.avatarKey && row[col.avatarKey] != null ? String(row[col.avatarKey]) : "";
    if (!primary && !secondary) return <span style={{ color: "#94a3b8" }}>—</span>;
    const label = primary || secondary;
    const { bg, fg } = avatarColorFor(label);
    return (
      <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
        {avatarUrl && /^https?:\/\//i.test(avatarUrl) ? (
          <img
            src={avatarUrl}
            alt={label}
            style={{
              width: "28px",
              height: "28px",
              borderRadius: "999px",
              objectFit: "cover",
              flexShrink: 0,
            }}
          />
        ) : (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: "28px",
              height: "28px",
              borderRadius: "999px",
              backgroundColor: bg,
              color: fg,
              fontSize: "11px",
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {initialsForName(label)}
          </span>
        )}
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: "12.5px",
              lineHeight: "16px",
              fontWeight: 600,
              color: "#0f172a",
              overflowWrap: "anywhere",
            }}
          >
            {label}
          </div>
          {secondary ? (
            <div
              style={{
                fontSize: "11px",
                lineHeight: "14px",
                color: "#64748b",
                overflowWrap: "anywhere",
              }}
            >
              {secondary}
            </div>
          ) : null}
        </div>
      </div>
    );
  }
  if (raw === null || raw === undefined || raw === "") {
    return <span style={{ color: "#94a3b8" }}>—</span>;
  }
  const str = typeof raw === "object" ? JSON.stringify(raw) : String(raw);
  const low = str.trim().toLowerCase();

  const renderCellTag = (tone: TagTone, variant: TagVariant, icon: TagIcon) => {
    const { bg, fg, border, symbol } = resolveTagVisual(str, tone, variant, surface, icon);
    const hasBorder = border !== "transparent";
    return (
      <span
        style={{
          display: "inline-block",
          padding: hasBorder ? "2px 9px" : "3px 10px",
          backgroundColor: bg,
          border: hasBorder ? `1px solid ${border}` : undefined,
          color: fg,
          fontSize: "11px",
          lineHeight: "16px",
          fontWeight: 600,
          borderRadius: "999px",
          whiteSpace: "nowrap",
        }}
      >
        {symbol ? `${symbol} ` : ""}
        {str}
      </span>
    );
  };

  if (format === "tag_soft") return renderCellTag("auto", "soft", "auto");
  if (format === "tag_outlined") return renderCellTag("auto", "outlined", "auto");
  if (format === "tag_solid") return renderCellTag("auto", "solid", "auto");

  if (format === "verified_pill") {
    const ok = ["verified", "true", "yes", "ok", "passed", "pass", "1"].includes(low);
    return renderCellTag(ok ? "indigo" : "amber", "soft", ok ? "check" : "spinner");
  }
  if (format === "outline_status_pill") {
    const ok = [
      "active",
      "confirmed",
      "verified",
      "ok",
      "pass",
      "passed",
      "success",
      "paid",
      "done",
      "200",
    ].includes(low);
    const bad = ["blocked", "fail", "failed", "error", "rejected"].includes(low);
    return renderCellTag(
      ok ? "green" : bad ? "red" : "amber",
      "outlined",
      ok ? "check" : bad ? "block" : "minus",
    );
  }
  if (format === "mono") {
    return (
      <span
        style={{
          fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
          fontSize: "11.5px",
          color: "#334155",
        }}
      >
        {str}
      </span>
    );
  }
  if (format === "status_pill") {
    return renderCellTag("auto", "soft", "none");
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
                        {formatCellValue(row[col.key], col.format, row, col)}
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
            { label: "User Profile (Avatar + Email)", value: "user_profile" },
            { label: "Tag Pill — Soft Tinted", value: "tag_soft" },
            { label: "Tag Pill — Outlined Border", value: "tag_outlined" },
            { label: "Tag Pill — Solid Fill", value: "tag_solid" },
            { label: "Verified Pill (Blue/Amber)", value: "verified_pill" },
            { label: "Account Pill (Green/Amber Border)", value: "outline_status_pill" },
            { label: "Monospace (IP / ID)", value: "mono" },
            { label: "Number", value: "number" },
            { label: "Currency ($)", value: "currency" },
            { label: "Status Pill", value: "status_pill" },
            { label: "Link", value: "link" },
            { label: "Date", value: "date" },
          ],
        },
        secondaryKey: { type: "text", label: "Secondary Key (for User Profile)" },
        avatarKey: { type: "text", label: "Avatar URL Key (optional)" },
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

function DirectoryTablePreview(props: DirectoryTableBlockProps) {
  const { tables, activeTableRef } = useEmailBuilderData();
  const effectiveRef = props.tableRef?.trim() || activeTableRef;
  const matchedTable = resolveTableByRef(tables, effectiveRef);
  const realRows = normalizeTableRows(matchedTable);
  const rows = realRows.length > 0 ? realRows : SAMPLE_DIRECTORY_ROWS;

  const derivedCols: DataTableColumnDef[] =
    props.columns && props.columns.length > 0
      ? props.columns
      : matchedTable && matchedTable.columns.length > 0
        ? matchedTable.columns.slice(0, 5).map((c) => ({
            key: c.name,
            label: c.name,
            align: "left" as const,
            format: c.type === "status" ? ("outline_status_pill" as const) : ("text" as const),
          }))
        : [
            {
              key: "name",
              label: "User Details",
              secondaryKey: "email",
              align: "left",
              format: "user_profile",
            },
            { key: "ip_address", label: "IP Address", align: "left", format: "mono" },
            { key: "email_status", label: "Email Status", align: "left", format: "verified_pill" },
            {
              key: "account_status",
              label: "Account Status",
              align: "left",
              format: "outline_status_pill",
            },
            { key: "registered", label: "Registered", align: "left", format: "date" },
          ];

  const borderColor = props.borderColor || "#e2e8f0";
  const accentColor = props.accentColor || "#6366f1";
  const visibleRows = rows.slice(0, Math.min(props.maxRows || 15, 8));

  return (
    <div style={{ padding: "8px 0" }}>
      <div
        style={{
          border: `1px solid ${borderColor}`,
          borderRadius: "10px",
          backgroundColor: "#ffffff",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "10px 14px",
            borderBottom: `1px solid ${borderColor}`,
            backgroundColor: "#ffffff",
          }}
        >
          <span
            style={{
              display: "inline-block",
              padding: "4px 10px",
              border: `1px solid ${borderColor}`,
              borderRadius: "6px",
              fontSize: "12px",
              fontWeight: 600,
              color: "#0f172a",
              backgroundColor: "#f8fafc",
            }}
          >
            {props.title || "All Users"}
          </span>
          {props.actionLabel ? (
            <span
              style={{
                display: "inline-block",
                padding: "4px 10px",
                border: `1px solid ${borderColor}`,
                borderRadius: "6px",
                fontSize: "11.5px",
                fontWeight: 600,
                color: accentColor,
                backgroundColor: "#ffffff",
              }}
            >
              {props.actionLabel}
            </span>
          ) : (
            <span style={{ fontSize: "11px", color: "#64748b" }}>{rows.length} total</span>
          )}
        </div>

        <div style={{ width: "100%", overflowX: "auto" }}>
          <table
            cellPadding={0}
            cellSpacing={0}
            width="100%"
            style={{ width: "100%", borderCollapse: "collapse", backgroundColor: "#ffffff" }}
          >
            <thead>
              <tr>
                {derivedCols.map((col, idx) => (
                  <th
                    key={`${col.key}-${idx}`}
                    style={{
                      padding: "9px 12px",
                      backgroundColor: "#f8fafc",
                      color: "#475569",
                      fontSize: "11px",
                      fontWeight: 600,
                      textAlign: col.align || "left",
                      borderBottom: `1px solid ${borderColor}`,
                      whiteSpace: "nowrap",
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
                      padding: "20px 14px",
                      textAlign: "center",
                      color: "#64748b",
                      fontSize: "12.5px",
                    }}
                  >
                    {props.emptyStateText || "No directory records captured yet."}
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {derivedCols.map((col, cIdx) => (
                      <td
                        key={`${col.key}-${cIdx}`}
                        style={{
                          padding: "9px 12px",
                          backgroundColor: "#ffffff",
                          color: "#1e293b",
                          fontSize: "12px",
                          textAlign: col.align || "left",
                          borderBottom: "1px solid #f1f5f9",
                          verticalAlign: "middle",
                        }}
                      >
                        {formatCellValue(row[col.key], col.format, row, col)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div
          style={{
            padding: "8px 14px",
            backgroundColor: "#f8fafc",
            borderTop: `1px solid ${borderColor}`,
            fontSize: "11px",
            color: "#64748b",
            textAlign: "right",
          }}
        >
          Showing {visibleRows.length} of {rows.length} record(s)
        </div>
      </div>
    </div>
  );
}

export const DirectoryTableBlock: ComponentConfig<DirectoryTableBlockProps> = {
  label: "Directory / User Table",
  fields: {
    title: { type: "text", label: "Header Badge Title", contentEditable: true },
    actionLabel: { type: "text", label: "Header CTA Label (optional)" },
    actionHref: { type: "text", label: "Header CTA URL" },
    tableRef: { type: "text", label: "Captured Table (ID or Name)" },
    columns: {
      type: "array",
      label: "Columns",
      getItemSummary: (item) => item.label || item.key || "Column",
      arrayFields: {
        key: { type: "text", label: "Primary Key" },
        label: { type: "text", label: "Header Label" },
        format: {
          type: "select",
          label: "Cell Format",
          options: [
            { label: "User Profile (Avatar + Email)", value: "user_profile" },
            { label: "Tag Pill — Soft Tinted", value: "tag_soft" },
            { label: "Tag Pill — Outlined Border", value: "tag_outlined" },
            { label: "Tag Pill — Solid Fill", value: "tag_solid" },
            { label: "Verified Pill (Blue/Amber)", value: "verified_pill" },
            { label: "Account Pill (Green/Amber Border)", value: "outline_status_pill" },
            { label: "Monospace (IP / ID)", value: "mono" },
            { label: "Text", value: "text" },
            { label: "Date", value: "date" },
            { label: "Currency ($)", value: "currency" },
            { label: "Link", value: "link" },
          ],
        },
        secondaryKey: { type: "text", label: "Secondary Key (Email / Subtitle)" },
        avatarKey: { type: "text", label: "Avatar URL Key (optional)" },
        align: {
          type: "select",
          label: "Align",
          options: [
            { label: "Left", value: "left" },
            { label: "Center", value: "center" },
            { label: "Right", value: "right" },
          ],
        },
      },
    },
    maxRows: { type: "number", label: "Max Rows in Email", min: 1, max: 100 },
    borderColor: { type: "text", label: "Card Border Color" },
    accentColor: { type: "text", label: "Action Link Color" },
    emptyStateText: { type: "text", label: "Empty State Text" },
  },
  defaultProps: {
    title: "All Users",
    actionLabel: "View Directory",
    actionHref: "https://example.com/databases/tables",
    tableRef: "",
    columns: [
      {
        key: "name",
        label: "User Details",
        secondaryKey: "email",
        align: "left",
        format: "user_profile",
      },
      { key: "ip_address", label: "IP Address", align: "left", format: "mono" },
      { key: "email_status", label: "Email Status", align: "left", format: "verified_pill" },
      {
        key: "account_status",
        label: "Account Status",
        align: "left",
        format: "outline_status_pill",
      },
      { key: "registered", label: "Registered", align: "left", format: "date" },
    ],
    maxRows: 15,
    borderColor: "#e2e8f0",
    accentColor: "#6366f1",
    emptyStateText: "No directory records captured yet.",
  },
  render: (props) => <DirectoryTablePreview {...props} />,
};

export type LedgerBentoBlockProps = {
  primaryLabel: string;
  primaryTag: string;
  primaryValue: string;
  primaryBgColor: string;
  leftLabel: string;
  leftTag: string;
  leftValue: string;
  leftBgColor: string;
  rightLabel: string;
  rightValue: string;
  rightBgColor: string;
};

export const LedgerBentoBlock: ComponentConfig<LedgerBentoBlockProps> = {
  label: "Ledger Bento KPI Grid",
  fields: {
    primaryLabel: { type: "text", label: "Top Card Label" },
    primaryTag: { type: "text", label: "Top Boxed Tag" },
    primaryValue: { type: "text", label: "Top Big Figure", contentEditable: true },
    primaryBgColor: { type: "text", label: "Top Card BG" },
    leftLabel: { type: "text", label: "Bottom Left Label" },
    leftTag: { type: "text", label: "Bottom Left Tag" },
    leftValue: { type: "text", label: "Bottom Left Figure", contentEditable: true },
    leftBgColor: { type: "text", label: "Bottom Left BG" },
    rightLabel: { type: "text", label: "Bottom Right Label" },
    rightValue: { type: "text", label: "Bottom Right Figure", contentEditable: true },
    rightBgColor: { type: "text", label: "Bottom Right BG" },
  },
  defaultProps: {
    primaryLabel: "GROSS OPERATING OUTFLOW",
    primaryTag: "Rows ({{table.row_count}})",
    primaryValue: "US$ 711,862",
    primaryBgColor: "#f0ef56",
    leftLabel: "GROSS OPERATING INFLOW",
    leftTag: "Entries",
    leftValue: "{{table.row_count}}",
    leftBgColor: "#fdb5e4",
    rightLabel: "RECONCILED",
    rightValue: "5",
    rightBgColor: "#ff5a26",
  },
  render: (props) => (
    <div style={{ padding: "4px 0" }}>
      <div
        style={{
          backgroundColor: props.primaryBgColor || "#f0ef56",
          padding: "14px 16px",
          marginBottom: "6px",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "8px",
          }}
        >
          <span
            style={{
              fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
              fontSize: "10px",
              fontWeight: 700,
              letterSpacing: "0.08em",
              color: "#111111",
            }}
          >
            {props.primaryLabel}
          </span>
          {props.primaryTag ? (
            <span
              style={{
                border: "1px solid #111111",
                padding: "2px 6px",
                fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
                fontSize: "10px",
                color: "#111111",
                whiteSpace: "nowrap",
              }}
            >
              {props.primaryTag}
            </span>
          ) : null}
        </div>
        <div
          style={{
            marginTop: "16px",
            fontSize: "28px",
            lineHeight: "32px",
            letterSpacing: "-0.02em",
            color: "#111111",
            overflowWrap: "anywhere",
          }}
        >
          {props.primaryValue}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <div
          style={{
            backgroundColor: props.leftBgColor || "#fdb5e4",
            padding: "12px 14px",
            minWidth: 0,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: "6px",
            }}
          >
            <span
              style={{
                fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
                fontSize: "9.5px",
                fontWeight: 700,
                letterSpacing: "0.07em",
                color: "#111111",
              }}
            >
              {props.leftLabel}
            </span>
            {props.leftTag ? (
              <span
                style={{
                  border: "1px solid #111111",
                  padding: "1px 5px",
                  fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
                  fontSize: "9.5px",
                  color: "#111111",
                }}
              >
                {props.leftTag}
              </span>
            ) : null}
          </div>
          <div
            style={{
              marginTop: "14px",
              fontSize: "22px",
              lineHeight: "26px",
              color: "#111111",
              overflowWrap: "anywhere",
            }}
          >
            {props.leftValue}
          </div>
        </div>

        <div
          style={{
            backgroundColor: props.rightBgColor || "#ff5a26",
            padding: "12px 14px",
            minWidth: 0,
          }}
        >
          <div
            style={{
              fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
              fontSize: "9.5px",
              fontWeight: 700,
              letterSpacing: "0.07em",
              color: "#111111",
            }}
          >
            {props.rightLabel}
          </div>
          <div
            style={{
              marginTop: "14px",
              fontSize: "22px",
              lineHeight: "26px",
              color: "#111111",
              overflowWrap: "anywhere",
            }}
          >
            {props.rightValue}
          </div>
        </div>
      </div>
    </div>
  ),
};

export type LedgerTableBlockProps = {
  title: string;
  badgeText: string;
  tableRef: string;
  columns: DataTableColumnDef[];
  maxRows: number;
  surfaceColor: string;
  rowAltColor: string;
  borderColor: string;
  accentColor: string;
  emptyStateText: string;
};

const SAMPLE_LEDGER_ROWS: Record<string, unknown>[] = [
  {
    entry_id: "LDG-2026-096",
    category: "CLOUD & INFRASTRUCTURE",
    status: "Verified",
    recorded_at: "WED 28 OCT",
    amount: 21200,
  },
  {
    entry_id: "LDG-2026-095",
    category: "PAYROLL & BENEFITS",
    status: "Active",
    recorded_at: "TUE 27 OCT",
    amount: 14850,
  },
  {
    entry_id: "LDG-2026-094",
    category: "ADVERTISING",
    status: "Unverified",
    recorded_at: "MON 26 OCT",
    amount: 6420,
  },
  {
    entry_id: "LDG-2026-093",
    category: "ARR SETTLEMENT",
    status: "Blocked",
    recorded_at: "FRI 23 OCT",
    amount: 3190,
  },
];

function LedgerTablePreview(props: LedgerTableBlockProps) {
  const { tables, activeTableRef } = useEmailBuilderData();
  const effectiveRef = props.tableRef?.trim() || activeTableRef;
  const matchedTable = resolveTableByRef(tables, effectiveRef);
  const realRows = normalizeTableRows(matchedTable);
  const rows = realRows.length > 0 ? realRows : SAMPLE_LEDGER_ROWS;

  const derivedCols: DataTableColumnDef[] =
    props.columns && props.columns.length > 0
      ? props.columns
      : matchedTable && matchedTable.columns.length > 0
        ? matchedTable.columns.slice(0, 5).map((c) => ({
            key: c.name,
            label: c.name.toUpperCase(),
            align: c.type === "number" ? ("right" as const) : ("left" as const),
            format:
              c.type === "status"
                ? ("tag_soft" as const)
                : c.type === "number"
                  ? ("currency" as const)
                  : ("mono" as const),
          }))
        : [
            { key: "entry_id", label: "ENTRY", align: "left", format: "mono" },
            { key: "category", label: "CATEGORY", align: "left", format: "text" },
            { key: "status", label: "STATUS", align: "left", format: "tag_soft" },
            { key: "recorded_at", label: "DATE", align: "left", format: "mono" },
            { key: "amount", label: "AMOUNT", align: "right", format: "currency" },
          ];

  const surfaceBg = props.surfaceColor || "#111111";
  const rowAltBg = props.rowAltColor || "#161616";
  const borderColor = props.borderColor || "#2b2b2b";
  const accentColor = props.accentColor || "#f0ef56";
  const visibleRows = rows.slice(0, Math.min(props.maxRows || 15, 8));

  return (
    <div style={{ padding: "8px 0" }}>
      <div style={{ border: `1px solid ${borderColor}`, backgroundColor: surfaceBg }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "10px 12px",
            borderBottom: `1px solid ${borderColor}`,
          }}
        >
          <span
            style={{
              fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
              fontSize: "10px",
              fontWeight: 700,
              letterSpacing: "0.08em",
              color: "#e4e4e7",
              textTransform: "uppercase",
            }}
          >
            {props.title || "LEDGER ENTRIES"}
          </span>
          <span
            style={{
              backgroundColor: accentColor,
              color: "#111111",
              padding: "2px 7px",
              fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
              fontSize: "10px",
              fontWeight: 700,
            }}
          >
            {props.badgeText || `ENTRIES (${rows.length})`}
          </span>
        </div>

        <div style={{ width: "100%", overflowX: "auto" }}>
          <table
            cellPadding={0}
            cellSpacing={0}
            width="100%"
            style={{ width: "100%", borderCollapse: "collapse", backgroundColor: surfaceBg }}
          >
            <thead>
              <tr>
                {derivedCols.map((col, idx) => (
                  <th
                    key={`${col.key}-${idx}`}
                    style={{
                      padding: "8px 12px",
                      backgroundColor: rowAltBg,
                      color: "#a1a1aa",
                      fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
                      fontSize: "10px",
                      fontWeight: 700,
                      letterSpacing: "0.07em",
                      textTransform: "uppercase",
                      textAlign: col.align || "left",
                      borderBottom: `1px solid ${borderColor}`,
                      whiteSpace: "nowrap",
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
                      padding: "18px 12px",
                      textAlign: "center",
                      color: "#71717a",
                      fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
                      fontSize: "11px",
                    }}
                  >
                    {props.emptyStateText || "NO LEDGER ENTRIES RECORDED."}
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, rIdx) => {
                  const bg = rIdx % 2 === 1 ? rowAltBg : surfaceBg;
                  return (
                    <tr key={rIdx}>
                      {derivedCols.map((col, cIdx) => {
                        const rendered = formatCellValue(
                          row[col.key],
                          col.format,
                          row,
                          col,
                          "dark",
                        );
                        return (
                          <td
                            key={`${col.key}-${cIdx}`}
                            style={{
                              padding: "9px 12px",
                              backgroundColor: bg,
                              color: col.format === "currency" ? accentColor : "#f4f4f5",
                              fontFamily:
                                col.format === "currency"
                                  ? "'SFMono-Regular', Consolas, Menlo, monospace"
                                  : undefined,
                              fontWeight: col.format === "currency" ? 600 : undefined,
                              fontSize: "12px",
                              textAlign: col.align || "left",
                              borderBottom: `1px solid ${borderColor}`,
                              verticalAlign: "middle",
                            }}
                          >
                            {rendered}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div
          style={{
            padding: "8px 12px",
            backgroundColor: rowAltBg,
            fontFamily: "'SFMono-Regular', Consolas, Menlo, monospace",
            fontSize: "10px",
            letterSpacing: "0.06em",
            color: "#a1a1aa",
            textTransform: "uppercase",
          }}
        >
          <span style={{ color: accentColor }}>■</span> SHOWING {visibleRows.length} OF{" "}
          {rows.length} ENTRIES
        </div>
      </div>
    </div>
  );
}

export const LedgerTableBlock: ComponentConfig<LedgerTableBlockProps> = {
  label: "Ledger Dark Styled Table",
  fields: {
    title: { type: "text", label: "Mono Header Title", contentEditable: true },
    badgeText: { type: "text", label: "Accent Badge Text" },
    tableRef: { type: "text", label: "Captured Table (ID or Name)" },
    columns: {
      type: "array",
      label: "Columns",
      getItemSummary: (item) => item.label || item.key || "Column",
      arrayFields: {
        key: { type: "text", label: "Field Key" },
        label: { type: "text", label: "Header Label" },
        format: {
          type: "select",
          label: "Cell Format",
          options: [
            { label: "Monospace (Entry / Date)", value: "mono" },
            { label: "Text", value: "text" },
            { label: "Currency ($ Accent)", value: "currency" },
            { label: "Tag Pill — Soft Dark", value: "tag_soft" },
            { label: "Tag Pill — Outlined Dark", value: "tag_outlined" },
            { label: "Tag Pill — Solid Vivid", value: "tag_solid" },
            { label: "Link", value: "link" },
          ],
        },
        align: {
          type: "select",
          label: "Align",
          options: [
            { label: "Left", value: "left" },
            { label: "Center", value: "center" },
            { label: "Right", value: "right" },
          ],
        },
      },
    },
    maxRows: { type: "number", label: "Max Rows in Email", min: 1, max: 100 },
    surfaceColor: { type: "text", label: "Dark Surface BG" },
    rowAltColor: { type: "text", label: "Striped Row BG" },
    borderColor: { type: "text", label: "Grid Border Color" },
    accentColor: { type: "text", label: "Highlight Accent Color" },
    emptyStateText: { type: "text", label: "Empty State Text" },
  },
  defaultProps: {
    title: "LEDGER ENTRIES",
    badgeText: "ENTRIES ({{table.row_count}})",
    tableRef: "",
    columns: [
      { key: "entry_id", label: "ENTRY", align: "left", format: "mono" },
      { key: "category", label: "CATEGORY", align: "left", format: "text" },
      { key: "status", label: "STATUS", align: "left", format: "tag_soft" },
      { key: "recorded_at", label: "DATE", align: "left", format: "mono" },
      { key: "amount", label: "AMOUNT", align: "right", format: "currency" },
    ],
    maxRows: 15,
    surfaceColor: "#111111",
    rowAltColor: "#161616",
    borderColor: "#2b2b2b",
    accentColor: "#f0ef56",
    emptyStateText: "NO LEDGER ENTRIES RECORDED.",
  },
  render: (props) => <LedgerTablePreview {...props} />,
};
