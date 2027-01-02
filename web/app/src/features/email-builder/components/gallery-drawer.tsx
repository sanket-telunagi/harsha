import { Drawer } from "@puckeditor/core";
import {
  Award,
  Columns2,
  Columns3,
  Database,
  FileSpreadsheet,
  Heading,
  Image as ImageIcon,
  LayoutTemplate,
  ListChecks,
  Minus,
  MousePointerClick,
  PanelBottom,
  PanelTop,
  Rows3,
  Search,
  Sparkles,
  Square,
  Table2,
  Type,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  UiSdkTabs,
  UiSdkTabsIndicator,
  UiSdkTabsList,
  UiSdkTabsTab,
} from "@/components/ui-sdk/tabs";

interface GalleryItemMeta {
  name: string;
  title: string;
  description: string;
  group: "prebuilt" | "data" | "content" | "layout";
  badge?: string;
  icon: React.ReactNode;
}

const GALLERY_ITEMS: GalleryItemMeta[] = [
  // Prebuilt drag-and-drop section snippets
  {
    name: "HeaderLogoBarPreset",
    title: "Header Brand Bar",
    description: "Dark 2-column masthead with brand title and timestamp",
    group: "prebuilt",
    badge: "Section",
    icon: <PanelTop className="size-16 text-sky-500" />,
  },
  {
    name: "HeroBannerPreset",
    title: "Hero Banner + CTA",
    description: "Badge, headline, intro copy, and Outlook VML button",
    group: "prebuilt",
    badge: "Section",
    icon: <Sparkles className="size-16 text-indigo-500" />,
  },
  {
    name: "KpiRowPreset",
    title: "3-Column KPI Metrics",
    description: "Three Outlook-safe metric cards for counts & rates",
    group: "prebuilt",
    badge: "Section",
    icon: <LayoutTemplate className="size-16 text-emerald-500" />,
  },
  {
    name: "CapturedTableReportPreset",
    title: "Captured Data Report",
    description: "Heading, context summary, and bound Data Table",
    group: "prebuilt",
    badge: "Data",
    icon: <FileSpreadsheet className="size-16 text-blue-500" />,
  },
  {
    name: "DirectoryTablePreset",
    title: "Directory Table Card",
    description: "Card shell with user avatars, verified & account status pills",
    group: "prebuilt",
    badge: "Directory",
    icon: <Table2 className="size-16 text-indigo-500" />,
  },
  {
    name: "LedgerSummaryPreset",
    title: "Ledger Bento + Dark Table",
    description: "Dark #111111 editorial header, acid-yellow/pink/orange KPIs & ledger table",
    group: "prebuilt",
    badge: "Ledger",
    icon: <Sparkles className="size-16 text-amber-500" />,
  },
  {
    name: "AlertCalloutPreset",
    title: "Status Callout Banner",
    description: "Highlighted accent-border banner for alerts",
    group: "prebuilt",
    badge: "Section",
    icon: <Award className="size-16 text-amber-500" />,
  },
  {
    name: "FooterPreset",
    title: "Classic Email Footer",
    description: "Divider line with centered timestamp and links",
    group: "prebuilt",
    badge: "Section",
    icon: <PanelBottom className="size-16 text-slate-500" />,
  },
  // Collected data blocks
  {
    name: "DataTableBlock",
    title: "Collected Data Table",
    description: "Bind captured table rows with status pills & currency",
    group: "data",
    badge: "Table",
    icon: <Table2 className="size-16 text-blue-600" />,
  },
  {
    name: "DirectoryTableBlock",
    title: "Directory / User Table",
    description: "Avatars/initials, IP/mono, Verified & Active status pills",
    group: "data",
    badge: "Table",
    icon: <Table2 className="size-16 text-indigo-600" />,
  },
  {
    name: "LedgerTableBlock",
    title: "Ledger Dark Styled Table",
    description: "Dark editorial ledger grid with monospace headers & accent amounts",
    group: "data",
    badge: "Ledger",
    icon: <Table2 className="size-16 text-amber-500" />,
  },
  {
    name: "LedgerBentoBlock",
    title: "Ledger Bento KPI Grid",
    description: "Acid-yellow, pink & orange brutalist metric blocks",
    group: "data",
    badge: "Bento",
    icon: <LayoutTemplate className="size-16 text-amber-500" />,
  },
  {
    name: "KeyValueCardBlock",
    title: "Key-Value Summary Card",
    description: "2-column detail grid for single records or summaries",
    group: "data",
    badge: "Card",
    icon: <Database className="size-16 text-violet-500" />,
  },
  {
    name: "RecordListBlock",
    title: "Repeating Record Cards",
    description: "Stacked Outlook-safe cards for mobile-friendly digests",
    group: "data",
    badge: "Loop",
    icon: <ListChecks className="size-16 text-emerald-600" />,
  },
  {
    name: "StatusBadge",
    title: "Status Tag Pill",
    description: "Soft, outlined, or solid pill (Verified, Active, Blocked, Inactive, Unverified)",
    group: "data",
    badge: "Tag",
    icon: <Award className="size-16 text-indigo-500" />,
  },
  {
    name: "TagGroupBlock",
    title: "Tag Pill Group",
    description: "Horizontal row of semantic tags with light & dark surface variants",
    group: "data",
    badge: "Tags",
    icon: <Sparkles className="size-16 text-emerald-500" />,
  },
  // Content primitives
  {
    name: "Heading",
    title: "Heading",
    description: "H1 / H2 / H3 Outlook-safe heading",
    group: "content",
    icon: <Heading className="size-16 text-slate-700 dark:text-slate-200" />,
  },
  {
    name: "RichText",
    title: "Rich Text",
    description: "Inline-editable formatted text & {{variables}}",
    group: "content",
    icon: <Type className="size-16 text-slate-700 dark:text-slate-200" />,
  },
  {
    name: "Button",
    title: "Button (VML Rounded)",
    description: "Generates VML roundrect for Classic Outlook",
    group: "content",
    badge: "VML",
    icon: <MousePointerClick className="size-16 text-blue-500" />,
  },
  {
    name: "Image",
    title: "Image",
    description: "Fixed-pixel width image with optional link",
    group: "content",
    icon: <ImageIcon className="size-16 text-pink-500" />,
  },
  {
    name: "Divider",
    title: "Divider",
    description: "Horizontal rule across email width",
    group: "content",
    icon: <Minus className="size-16 text-slate-400" />,
  },
  {
    name: "Spacer",
    title: "Spacer",
    description: "Vertical whitespace in px",
    group: "content",
    icon: <Rows3 className="size-16 text-slate-400" />,
  },
  // Layout containers
  {
    name: "Section",
    title: "Section (1 Column)",
    description: "Full-width MJML section with optional VML background",
    group: "layout",
    icon: <Square className="size-16 text-slate-500" />,
  },
  {
    name: "TwoColumnSection",
    title: "2 Columns (50 / 50)",
    description: "Stacks cleanly on mobile, side-by-side in Outlook",
    group: "layout",
    icon: <Columns2 className="size-16 text-slate-500" />,
  },
  {
    name: "ThreeColumnSection",
    title: "3 Columns (33 / 33 / 33)",
    description: "Three equal MJML columns with independent drop slots",
    group: "layout",
    icon: <Columns3 className="size-16 text-slate-500" />,
  },
];

export function CustomGalleryDrawer() {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"all" | "prebuilt" | "data" | "content" | "layout">("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GALLERY_ITEMS.filter((item) => {
      if (tab !== "all" && item.group !== tab) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q)
      );
    });
  }, [query, tab]);

  return (
    <div className="flex h-full flex-col gap-10 p-10">
      <div className="relative">
        <Search className="pointer-events-none absolute left-10 top-1/2 size-14 -translate-y-1/2 text-secondary" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search blocks & presets..."
          aria-label="Search email components"
          className="h-32 pl-30 text-xs"
        />
      </div>

      <UiSdkTabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="w-full">
        <UiSdkTabsList className="relative grid w-full grid-cols-5 rounded-md border border-line bg-subtle p-[3px] text-[11px]">
          <UiSdkTabsIndicator className="pointer-events-none absolute top-[var(--active-tab-top)] left-[var(--active-tab-left)] z-0 h-[var(--active-tab-height)] w-[var(--active-tab-width)] rounded-[4px] border border-line/80 bg-field shadow-xs transition-[left,width,top,height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
          <UiSdkTabsTab value="all" className="relative z-10 cursor-pointer rounded-[4px] py-4 text-center font-medium text-secondary transition-colors hover:text-primary data-[active]:text-primary">
            All
          </UiSdkTabsTab>
          <UiSdkTabsTab value="prebuilt" className="relative z-10 cursor-pointer rounded-[4px] py-4 text-center font-medium text-secondary transition-colors hover:text-primary data-[active]:text-primary">
            Presets
          </UiSdkTabsTab>
          <UiSdkTabsTab value="data" className="relative z-10 cursor-pointer rounded-[4px] py-4 text-center font-medium text-secondary transition-colors hover:text-primary data-[active]:text-primary">
            Data
          </UiSdkTabsTab>
          <UiSdkTabsTab value="content" className="relative z-10 cursor-pointer rounded-[4px] py-4 text-center font-medium text-secondary transition-colors hover:text-primary data-[active]:text-primary">
            Blocks
          </UiSdkTabsTab>
          <UiSdkTabsTab value="layout" className="relative z-10 cursor-pointer rounded-[4px] py-4 text-center font-medium text-secondary transition-colors hover:text-primary data-[active]:text-primary">
            Grid
          </UiSdkTabsTab>
        </UiSdkTabsList>
      </UiSdkTabs>

      <div className="min-h-0 flex-1 overflow-y-auto pr-2">
        <Drawer>
          <div className="flex flex-col gap-6">
            {filtered.map((item, idx) => (
              <Drawer.Item key={item.name} name={item.name} index={idx} label={item.title}>
                {() => (
                  <div className="group flex cursor-grab items-start gap-10 rounded-xl border border-line bg-canvas p-10 transition-[color,background-color,border-color,opacity,transform] hover:border-line-focus hover:bg-subtle/60 active:cursor-grabbing">
                    <div className="mt-2 flex size-28 shrink-0 items-center justify-center rounded-lg border border-line/70 bg-subtle/70">
                      {item.icon}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-6">
                        <span className="truncate text-xs font-semibold text-primary">
                          {item.title}
                        </span>
                        {item.badge ? (
                          <span className="shrink-0 rounded-full bg-subtle px-6 py-1 text-[11px] font-medium text-secondary">
                            {item.badge}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-2 line-clamp-2 text-[11px] leading-snug text-secondary">
                        {item.description}
                      </p>
                    </div>
                  </div>
                )}
              </Drawer.Item>
            ))}
            {filtered.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line p-16 text-center text-xs text-secondary">
                No matching blocks or presets.
              </div>
            ) : null}
          </div>
        </Drawer>
      </div>
    </div>
  );
}
