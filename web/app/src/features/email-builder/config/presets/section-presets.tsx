import type { ComponentConfig, Slot } from "@puckeditor/core";

const ALLOW_INNER = [
  "Heading",
  "RichText",
  "Button",
  "Image",
  "Divider",
  "Spacer",
  "StatusBadge",
  "TagGroupBlock",
  "DataTableBlock",
  "DirectoryTableBlock",
  "LedgerBentoBlock",
  "LedgerTableBlock",
  "KeyValueCardBlock",
  "RecordListBlock",
];

type SingleSlotPresetProps = {
  backgroundColor: string;
  backgroundUrl?: string;
  paddingY: number;
  paddingX: number;
  accentBorderColor?: string;
  content: Slot;
};

type TwoSlotPresetProps = {
  backgroundColor: string;
  paddingY: number;
  paddingX: number;
  left: Slot;
  right: Slot;
};

type ThreeSlotPresetProps = {
  backgroundColor: string;
  paddingY: number;
  paddingX: number;
  left: Slot;
  center: Slot;
  right: Slot;
};

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

export const HeaderLogoBarPreset: ComponentConfig<TwoSlotPresetProps> = {
  label: "Header Brand Bar",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    paddingY: { type: "number", label: "Vertical Padding (px)" },
    paddingX: { type: "number", label: "Horizontal Padding (px)" },
    left: { type: "slot", allow: ALLOW_INNER },
    right: { type: "slot", allow: ALLOW_INNER },
  },
  defaultProps: {
    backgroundColor: "#0f172a",
    paddingY: 16,
    paddingX: 24,
    left: [
      {
        type: "Heading",
        props: {
          id: uid("hdr-brand"),
          text: "Tester Data Digest",
          level: "h3",
          color: "#ffffff",
          align: "left",
        },
      },
    ],
    right: [
      {
        type: "RichText",
        props: {
          id: uid("hdr-date"),
          content: "<p>{{now}}</p>",
          color: "#94a3b8",
          align: "right",
          fontSize: 12,
        },
      },
    ],
  },
  render: ({ backgroundColor, paddingY, paddingX, left: LeftSlot, right: RightSlot }) => (
    <div style={{ backgroundColor, padding: `${paddingY}px ${paddingX}px` }}>
      <div className="grid grid-cols-1 items-center gap-8 sm:grid-cols-2">
        <div className="min-w-0">
          <LeftSlot />
        </div>
        <div className="min-w-0">
          <RightSlot />
        </div>
      </div>
    </div>
  ),
};

export const HeroBannerPreset: ComponentConfig<SingleSlotPresetProps> = {
  label: "Hero Banner + CTA",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    backgroundUrl: { type: "text", label: "Background Image URL (VML)" },
    paddingY: { type: "number", label: "Vertical Padding (px)" },
    paddingX: { type: "number", label: "Horizontal Padding (px)" },
    content: { type: "slot", allow: ALLOW_INNER },
  },
  defaultProps: {
    backgroundColor: "#1e293b",
    backgroundUrl: "",
    paddingY: 32,
    paddingX: 24,
    content: [
      {
        type: "StatusBadge",
        props: {
          id: uid("hero-badge"),
          text: "AUTOMATED REPORT",
          backgroundColor: "#334155",
          color: "#e2e8f0",
          align: "left",
        },
      },
      {
        type: "Heading",
        props: {
          id: uid("hero-title"),
          text: "{{table.name}} Summary",
          level: "h1",
          color: "#ffffff",
          align: "left",
        },
      },
      {
        type: "RichText",
        props: {
          id: uid("hero-body"),
          content:
            "<p>Here is the latest snapshot of <strong>{{table.row_count}}</strong> captured records formatted for your team.</p>",
          color: "#cbd5e1",
          align: "left",
          fontSize: 14,
        },
      },
      {
        type: "Button",
        props: {
          id: uid("hero-btn"),
          label: "Inspect in Workspace",
          href: "https://example.com/tables",
          backgroundColor: "#2563eb",
          color: "#ffffff",
          align: "left",
          borderRadius: 6,
          paddingY: 10,
          paddingX: 20,
          fontSize: 14,
        },
      },
    ],
  },
  render: ({ backgroundColor, backgroundUrl, paddingY, paddingX, content: ContentSlot }) => (
    <div
      style={{
        backgroundColor,
        backgroundImage: backgroundUrl ? `url(${backgroundUrl})` : undefined,
        backgroundSize: "cover",
        backgroundPosition: "center",
        padding: `${paddingY}px ${paddingX}px`,
      }}
    >
      <ContentSlot />
    </div>
  ),
};

export const KpiRowPreset: ComponentConfig<ThreeSlotPresetProps> = {
  label: "3-Column KPI Metrics",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    paddingY: { type: "number", label: "Vertical Padding (px)" },
    paddingX: { type: "number", label: "Horizontal Padding (px)" },
    left: { type: "slot", allow: ALLOW_INNER },
    center: { type: "slot", allow: ALLOW_INNER },
    right: { type: "slot", allow: ALLOW_INNER },
  },
  defaultProps: {
    backgroundColor: "#f8fafc",
    paddingY: 20,
    paddingX: 24,
    left: [
      {
        type: "Heading",
        props: {
          id: uid("kpi-1-v"),
          text: "{{table.row_count}}",
          level: "h3",
          fontSize: 15,
          color: "#0f172a",
          align: "center",
        },
      },
      {
        type: "RichText",
        props: {
          id: uid("kpi-1-l"),
          content: "<p>Captured Rows</p>",
          color: "#64748b",
          align: "center",
          fontSize: 12,
        },
      },
    ],
    center: [
      {
        type: "Heading",
        props: {
          id: uid("kpi-2-v"),
          text: "99.4%",
          level: "h2",
          fontSize: 18,
          color: "#16a34a",
          align: "center",
        },
      },
      {
        type: "RichText",
        props: {
          id: uid("kpi-2-l"),
          content: "<p>Success Rate</p>",
          color: "#64748b",
          align: "center",
          fontSize: 12,
        },
      },
    ],
    right: [
      {
        type: "Heading",
        props: {
          id: uid("kpi-3-v"),
          text: "142 ms",
          level: "h2",
          fontSize: 18,
          color: "#2563eb",
          align: "center",
        },
      },
      {
        type: "RichText",
        props: {
          id: uid("kpi-3-l"),
          content: "<p>Median Latency</p>",
          color: "#64748b",
          align: "center",
          fontSize: 12,
        },
      },
    ],
  },
  render: ({
    backgroundColor,
    paddingY,
    paddingX,
    left: LeftSlot,
    center: CenterSlot,
    right: RightSlot,
  }) => (
    <div style={{ backgroundColor, padding: `${paddingY}px ${paddingX}px`, overflow: "hidden" }}>
      <div className="grid grid-cols-1 gap-12 sm:grid-cols-3">
        <div className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white p-10">
          <LeftSlot />
        </div>
        <div className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white p-10">
          <CenterSlot />
        </div>
        <div className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white p-10">
          <RightSlot />
        </div>
      </div>
    </div>
  ),
};

export const CapturedTableReportPreset: ComponentConfig<SingleSlotPresetProps> = {
  label: "Captured Data Table Section",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    paddingY: { type: "number", label: "Vertical Padding (px)" },
    paddingX: { type: "number", label: "Horizontal Padding (px)" },
    content: { type: "slot", allow: ALLOW_INNER },
  },
  defaultProps: {
    backgroundColor: "#ffffff",
    paddingY: 24,
    paddingX: 24,
    content: [
      {
        type: "Heading",
        props: {
          id: uid("tbl-h"),
          text: "Captured Records ({{table.row_count}})",
          level: "h2",
          color: "#0f172a",
          align: "left",
        },
      },
      {
        type: "RichText",
        props: {
          id: uid("tbl-p"),
          content: "<p>Records synced from <strong>{{table.name}}</strong> as of {{now}}.</p>",
          color: "#475569",
          align: "left",
          fontSize: 14,
        },
      },
      {
        type: "DataTableBlock",
        props: {
          id: uid("tbl-data"),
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
      },
    ],
  },
  render: ({ backgroundColor, paddingY, paddingX, content: ContentSlot }) => (
    <div style={{ backgroundColor, padding: `${paddingY}px ${paddingX}px` }}>
      <ContentSlot />
    </div>
  ),
};

export const DirectoryTablePreset: ComponentConfig<SingleSlotPresetProps> = {
  label: "Directory Table Card",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    paddingY: { type: "number", label: "Vertical Padding (px)" },
    paddingX: { type: "number", label: "Horizontal Padding (px)" },
    content: { type: "slot", allow: ALLOW_INNER },
  },
  defaultProps: {
    backgroundColor: "#f8fafc",
    paddingY: 20,
    paddingX: 20,
    content: [
      {
        type: "Heading",
        props: {
          id: uid("dir-h"),
          text: "{{table.name}} Directory",
          level: "h2",
          color: "#0f172a",
          align: "left",
        },
      },
      {
        type: "RichText",
        props: {
          id: uid("dir-p"),
          content: "<p>Latest account &amp; verification records synced as of {{now}}.</p>",
          color: "#475569",
          align: "left",
          fontSize: 13,
        },
      },
      {
        type: "DirectoryTableBlock",
        props: {
          id: uid("dir-tbl"),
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
      },
    ],
  },
  render: ({ backgroundColor, paddingY, paddingX, content: ContentSlot }) => (
    <div style={{ backgroundColor, padding: `${paddingY}px ${paddingX}px`, overflow: "hidden" }}>
      <ContentSlot />
    </div>
  ),
};

export const LedgerSummaryPreset: ComponentConfig<SingleSlotPresetProps> = {
  label: "Ledger Bento + Dark Table",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    paddingY: { type: "number", label: "Vertical Padding (px)" },
    paddingX: { type: "number", label: "Horizontal Padding (px)" },
    content: { type: "slot", allow: ALLOW_INNER },
  },
  defaultProps: {
    backgroundColor: "#111111",
    paddingY: 24,
    paddingX: 20,
    content: [
      {
        type: "RichText",
        props: {
          id: uid("ldg-eyebrow"),
          content: "<p><strong>EXPENSES YEAR · FINANCE STORY · {{now}}</strong></p>",
          color: "#a1a1aa",
          align: "left",
          fontSize: 11,
        },
      },
      {
        type: "Heading",
        props: {
          id: uid("ldg-h"),
          text: "{{table.name}}: {{table.row_count}} ledger entries.",
          level: "h1",
          fontSize: 24,
          color: "#ffffff",
          align: "left",
        },
      },
      {
        type: "LedgerBentoBlock",
        props: {
          id: uid("ldg-bento"),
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
      },
      {
        type: "Spacer",
        props: { id: uid("ldg-sp"), height: 12 },
      },
      {
        type: "LedgerTableBlock",
        props: {
          id: uid("ldg-tbl"),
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
      },
    ],
  },
  render: ({ backgroundColor, paddingY, paddingX, content: ContentSlot }) => (
    <div style={{ backgroundColor, padding: `${paddingY}px ${paddingX}px`, overflow: "hidden" }}>
      <ContentSlot />
    </div>
  ),
};

export const AlertCalloutPreset: ComponentConfig<SingleSlotPresetProps> = {
  label: "Status Callout Banner",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    accentBorderColor: { type: "text", label: "Left Accent Color" },
    paddingY: { type: "number", label: "Vertical Padding (px)" },
    paddingX: { type: "number", label: "Horizontal Padding (px)" },
    content: { type: "slot", allow: ALLOW_INNER },
  },
  defaultProps: {
    backgroundColor: "#eff6ff",
    accentBorderColor: "#2563eb",
    paddingY: 16,
    paddingX: 24,
    content: [
      {
        type: "Heading",
        props: {
          id: uid("alert-h"),
          text: "Attention Required",
          level: "h3",
          color: "#1e3a8a",
          align: "left",
        },
      },
      {
        type: "RichText",
        props: {
          id: uid("alert-p"),
          content: "<p>A new batch of records was captured and is ready for review.</p>",
          color: "#1e40af",
          align: "left",
          fontSize: 13,
        },
      },
    ],
  },
  render: ({ backgroundColor, accentBorderColor, paddingY, paddingX, content: ContentSlot }) => (
    <div
      style={{
        backgroundColor,
        padding: `${paddingY}px ${paddingX}px`,
        borderLeft: accentBorderColor ? `4px solid ${accentBorderColor}` : undefined,
      }}
    >
      <ContentSlot />
    </div>
  ),
};

export const FooterPreset: ComponentConfig<SingleSlotPresetProps> = {
  label: "Classic Email Footer",
  fields: {
    backgroundColor: { type: "text", label: "Background Color" },
    paddingY: { type: "number", label: "Vertical Padding (px)" },
    paddingX: { type: "number", label: "Horizontal Padding (px)" },
    content: { type: "slot", allow: ALLOW_INNER },
  },
  defaultProps: {
    backgroundColor: "#f8fafc",
    paddingY: 20,
    paddingX: 24,
    content: [
      {
        type: "Divider",
        props: { id: uid("ftr-div"), color: "#e2e8f0", thickness: 1 },
      },
      {
        type: "RichText",
        props: {
          id: uid("ftr-txt"),
          content:
            "<p>Sent automatically from Tester Workbench • {{now}}<br/>Need to inspect raw rows? Open the Tables workspace.</p>",
          color: "#64748b",
          align: "center",
          fontSize: 12,
        },
      },
    ],
  },
  render: ({ backgroundColor, paddingY, paddingX, content: ContentSlot }) => (
    <div style={{ backgroundColor, padding: `${paddingY}px ${paddingX}px` }}>
      <ContentSlot />
    </div>
  ),
};
