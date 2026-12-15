import type { StarterTemplateDef } from "../types";

export const STARTER_TEMPLATES: StarterTemplateDef[] = [
  {
    id: "starter-captured-table-digest",
    name: "Captured Table Digest",
    description:
      "Header bar, KPI metrics, full collected data table with status pills, CTA button, and classic Outlook footer.",
    category: "reports",
    badge: "Data Report",
    data: {
      root: {
        props: {
          subjectTemplate: "Data Digest: {{table.name}} ({{table.row_count}} records)",
          previewText: "{{table.row_count}} records captured in {{table.name}} as of {{now}}",
          bodyBackgroundColor: "#f1f5f9",
          canvasWidth: 600,
          fontFamily: "Arial, Helvetica, sans-serif",
          globalTextColor: "#1e293b",
        },
      },
      content: [
        {
          type: "HeaderLogoBarPreset",
          props: {
            id: "tpl1-hdr",
            backgroundColor: "#0f172a",
            paddingY: 16,
            paddingX: 24,
            left: [
              {
                type: "Heading",
                props: {
                  id: "tpl1-brand",
                  text: "Captured Data Digest",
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
                  id: "tpl1-date",
                  content: "<p>{{now}}</p>",
                  color: "#94a3b8",
                  align: "right",
                  fontSize: 12,
                },
              },
            ],
          },
        },
        {
          type: "KpiRowPreset",
          props: {
            id: "tpl1-kpis",
            backgroundColor: "#f8fafc",
            paddingY: 20,
            paddingX: 24,
            left: [
              {
                type: "Heading",
                props: {
                  id: "tpl1-k1-v",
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
                  id: "tpl1-k1-l",
                  content: "<p>Total Rows</p>",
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
                  id: "tpl1-k2-v",
                  text: "{{table.name}}",
                  level: "h3",
                  fontSize: 15,
                  color: "#2563eb",
                  align: "center",
                },
              },
              {
                type: "RichText",
                props: {
                  id: "tpl1-k2-l",
                  content: "<p>Source Table</p>",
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
                  id: "tpl1-k3-v",
                  text: "Ready",
                  level: "h2",
                  fontSize: 18,
                  color: "#16a34a",
                  align: "center",
                },
              },
              {
                type: "RichText",
                props: {
                  id: "tpl1-k3-l",
                  content: "<p>Sync Status</p>",
                  color: "#64748b",
                  align: "center",
                  fontSize: 12,
                },
              },
            ],
          },
        },
        {
          type: "CapturedTableReportPreset",
          props: {
            id: "tpl1-tbl-sec",
            backgroundColor: "#ffffff",
            paddingY: 24,
            paddingX: 24,
            content: [
              {
                type: "Heading",
                props: {
                  id: "tpl1-tbl-h",
                  text: "Latest Captured Records",
                  level: "h2",
                  color: "#0f172a",
                  align: "left",
                },
              },
              {
                type: "RichText",
                props: {
                  id: "tpl1-tbl-p",
                  content:
                    "<p>Below is a formatted view of the collected rows from <strong>{{table.name}}</strong>.</p>",
                  color: "#475569",
                  align: "left",
                  fontSize: 14,
                },
              },
              {
                type: "DataTableBlock",
                props: {
                  id: "tpl1-dt",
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
              {
                type: "Button",
                props: {
                  id: "tpl1-cta",
                  label: "Open Tables Workspace",
                  href: "https://example.com/databases/tables",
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
        },
        {
          type: "FooterPreset",
          props: {
            id: "tpl1-ftr",
            backgroundColor: "#f8fafc",
            paddingY: 20,
            paddingX: 24,
            content: [
              { type: "Divider", props: { id: "tpl1-div", color: "#e2e8f0", thickness: 1 } },
              {
                type: "RichText",
                props: {
                  id: "tpl1-ftr-txt",
                  content:
                    "<p>Generated automatically at {{now}} • Classic Outlook &amp; Webmail verified</p>",
                  color: "#64748b",
                  align: "center",
                  fontSize: 12,
                },
              },
            ],
          },
        },
      ],
    },
  },
  {
    id: "starter-record-alert",
    name: "Single Record / Order Alert",
    description:
      "Status alert banner with a 2-column key-value summary card and VML action button.",
    category: "notifications",
    badge: "Alert",
    data: {
      root: {
        props: {
          subjectTemplate: "Alert: New Record Captured in {{table.name}}",
          previewText: "Review captured record details from {{table.name}}",
          bodyBackgroundColor: "#f1f5f9",
          canvasWidth: 600,
          fontFamily: "Arial, Helvetica, sans-serif",
          globalTextColor: "#1e293b",
        },
      },
      content: [
        {
          type: "AlertCalloutPreset",
          props: {
            id: "tpl2-alert",
            backgroundColor: "#eff6ff",
            accentBorderColor: "#2563eb",
            paddingY: 18,
            paddingX: 24,
            content: [
              {
                type: "StatusBadge",
                props: {
                  id: "tpl2-badge",
                  text: "NEW CAPTURE",
                  backgroundColor: "#dbeafe",
                  color: "#1d4ed8",
                  align: "left",
                },
              },
              {
                type: "Heading",
                props: {
                  id: "tpl2-h",
                  text: "Record Notification",
                  level: "h2",
                  color: "#1e3a8a",
                  align: "left",
                },
              },
            ],
          },
        },
        {
          type: "Section",
          props: {
            id: "tpl2-body",
            backgroundColor: "#ffffff",
            backgroundUrl: "",
            paddingY: 24,
            paddingX: 24,
            accentBorderColor: "",
            content: [
              {
                type: "KeyValueCardBlock",
                props: {
                  id: "tpl2-kv",
                  title: "Captured Summary",
                  backgroundColor: "#f8fafc",
                  borderColor: "#e2e8f0",
                  items: [
                    { label: "Table", value: "{{table.name}}" },
                    { label: "Total Records", value: "{{table.row_count}}" },
                    { label: "Captured At", value: "{{now}}" },
                  ],
                },
              },
              {
                type: "Spacer",
                props: { id: "tpl2-sp", height: 12 },
              },
              {
                type: "Button",
                props: {
                  id: "tpl2-btn",
                  label: "Review Record",
                  href: "https://example.com/databases/tables",
                  backgroundColor: "#0f172a",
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
        },
      ],
    },
  },
  {
    id: "starter-card-digest",
    name: "Card List Digest",
    description:
      "Hero banner paired with repeating record cards—ideal for tables with long descriptions.",
    category: "digests",
    badge: "Cards",
    data: {
      root: {
        props: {
          subjectTemplate: "{{table.name}} — Activity Cards ({{table.row_count}})",
          previewText: "Card summary for {{table.name}}",
          bodyBackgroundColor: "#f1f5f9",
          canvasWidth: 600,
          fontFamily: "Arial, Helvetica, sans-serif",
          globalTextColor: "#1e293b",
        },
      },
      content: [
        {
          type: "HeroBannerPreset",
          props: {
            id: "tpl3-hero",
            backgroundColor: "#1e293b",
            backgroundUrl: "",
            paddingY: 28,
            paddingX: 24,
            content: [
              {
                type: "Heading",
                props: {
                  id: "tpl3-h",
                  text: "{{table.name}} Highlights",
                  level: "h1",
                  color: "#ffffff",
                  align: "left",
                },
              },
              {
                type: "RichText",
                props: {
                  id: "tpl3-p",
                  content: "<p>A mobile &amp; Outlook friendly card digest of captured items.</p>",
                  color: "#cbd5e1",
                  align: "left",
                  fontSize: 14,
                },
              },
            ],
          },
        },
        {
          type: "Section",
          props: {
            id: "tpl3-sec",
            backgroundColor: "#ffffff",
            backgroundUrl: "",
            paddingY: 20,
            paddingX: 24,
            accentBorderColor: "",
            content: [
              {
                type: "RecordListBlock",
                props: {
                  id: "tpl3-list",
                  tableRef: "",
                  titleField: "order_id",
                  subtitleField: "customer",
                  badgeField: "status",
                  maxItems: 10,
                  borderColor: "#e2e8f0",
                },
              },
            ],
          },
        },
      ],
    },
  },
  {
    id: "starter-blank",
    name: "Blank Outlook-Safe Email",
    description: "Clean single-section canvas ready for dragging your own blocks and presets.",
    category: "blank",
    badge: "Blank",
    data: {
      root: {
        props: {
          subjectTemplate: "Update from {{table.name}}",
          previewText: "",
          bodyBackgroundColor: "#f1f5f9",
          canvasWidth: 600,
          fontFamily: "Arial, Helvetica, sans-serif",
          globalTextColor: "#1e293b",
        },
      },
      content: [
        {
          type: "Section",
          props: {
            id: "tpl4-sec",
            backgroundColor: "#ffffff",
            backgroundUrl: "",
            paddingY: 28,
            paddingX: 24,
            accentBorderColor: "",
            content: [
              {
                type: "Heading",
                props: {
                  id: "tpl4-h",
                  text: "Hello Team,",
                  level: "h2",
                  color: "#0f172a",
                  align: "left",
                },
              },
              {
                type: "RichText",
                props: {
                  id: "tpl4-p",
                  content:
                    "<p>Drag components or prebuilt sections from the gallery on the left.</p>",
                  color: "#334155",
                  align: "left",
                  fontSize: 14,
                },
              },
            ],
          },
        },
      ],
    },
  },
  {
    id: "starter-user-directory",
    name: "User & Account Directory",
    description:
      "Clean card table with user avatar/initials, email subtitle, IP address, Verified pill, Active/Inactive badge, and registration date.",
    category: "reports",
    badge: "Directory",
    data: {
      root: {
        props: {
          subjectTemplate: "Directory Snapshot: {{table.name}} ({{table.row_count}})",
          previewText: "Latest account and verification status for {{table.name}}",
          bodyBackgroundColor: "#f1f5f9",
          canvasWidth: 640,
          fontFamily: "Arial, Helvetica, sans-serif",
          globalTextColor: "#1e293b",
        },
      },
      content: [
        {
          type: "DirectoryTablePreset",
          props: {
            id: "tpl5-dir-sec",
            backgroundColor: "#f8fafc",
            paddingY: 20,
            paddingX: 20,
            content: [
              {
                type: "Heading",
                props: {
                  id: "tpl5-h",
                  text: "{{table.name}} Directory",
                  level: "h2",
                  color: "#0f172a",
                  align: "left",
                },
              },
              {
                type: "RichText",
                props: {
                  id: "tpl5-p",
                  content: "<p>Synced user &amp; verification summary as of {{now}}.</p>",
                  color: "#475569",
                  align: "left",
                  fontSize: 13,
                },
              },
              {
                type: "DirectoryTableBlock",
                props: {
                  id: "tpl5-tbl",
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
                    {
                      key: "email_status",
                      label: "Email Status",
                      align: "left",
                      format: "verified_pill",
                    },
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
        },
      ],
    },
  },
  {
    id: "starter-ledger-bento",
    name: "FY Ledger & Bento Report",
    description:
      "Matte dark #111111 editorial layout with acid-yellow, pink, and orange Bento metric cards and monospace ledger table.",
    category: "reports",
    badge: "Ledger",
    data: {
      root: {
        props: {
          subjectTemplate: "Ledger Digest: {{table.name}} ({{table.row_count}} entries)",
          previewText: "{{table.row_count}} entries recorded in {{table.name}} as of {{now}}",
          bodyBackgroundColor: "#09090b",
          canvasWidth: 640,
          fontFamily: "Arial, Helvetica, sans-serif",
          globalTextColor: "#f4f4f5",
        },
      },
      content: [
        {
          type: "LedgerSummaryPreset",
          props: {
            id: "tpl6-ldg-sec",
            backgroundColor: "#111111",
            paddingY: 24,
            paddingX: 20,
            content: [
              {
                type: "RichText",
                props: {
                  id: "tpl6-eye",
                  content: "<p><strong>EXPENSES YEAR · FINANCE STORY · {{now}}</strong></p>",
                  color: "#a1a1aa",
                  align: "left",
                  fontSize: 11,
                },
              },
              {
                type: "Heading",
                props: {
                  id: "tpl6-h",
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
                  id: "tpl6-bento",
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
                props: { id: "tpl6-sp", height: 12 },
              },
              {
                type: "LedgerTableBlock",
                props: {
                  id: "tpl6-tbl",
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
        },
      ],
    },
  },
];
