import {
  BookOpen,
  ChevronRight,
  Code2,
  Copy,
  Download,
  FilePlus,
  Folder,
  FolderInput,
  FolderPlus,
  Globe,
  GripVertical,
  Hexagon,
  History,
  Import,
  Layers,
  Loader2,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Server,
  Settings,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Type,
  Users,
} from "lucide-react";
import { memo, useCallback, useDeferredValue, useMemo, useState, useSyncExternalStore } from "react";
import { FontSettingsDialog } from "@/components/font-settings-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import {
  DEFAULT_FONT_SETTINGS,
  FONT_SIZES,
  MONO_FONTS,
  SANS_FONTS,
  useFontSettings,
} from "@/lib/font-settings";
import { cn } from "@/lib/utils";
import type {
  CollectionDetail,
  CollectionSummary,
  FolderItem,
  HistoryEntry,
  RequestSummary,
} from "../api";
import {
  formatDuration,
  loadToolbarRoutingVisibility,
  METHOD_COLORS,
  relativeTime,
  saveToolbarRoutingVisibility,
  STATUS_TEXT,
  statusVariant,
  subscribeToolbarRoutingVisibility,
  type ToolbarRoutingVisibility,
} from "../model";
import { SidebarRunnerPanel } from "./sidebar-runner-panel";

export interface SidebarActions {
  toggleCollection: (id: string) => void;
  openRequest: (summary: RequestSummary) => void;
  newRequest: (collectionId: string, folderId: string | null) => void;
  newGraphqlRequest?: (collectionId: string, folderId: string | null) => void;
  runCollection?: (summary: CollectionSummary) => void;
  openDocumentation?: (summary: CollectionSummary) => void;
  configureMockServer?: (summary: CollectionSummary) => void;
  renameCollection?: (summary: CollectionSummary) => void;
  duplicateCollection?: (summary: CollectionSummary) => void;
  exportCollection?: (
    summary: CollectionSummary,
    format: "tester" | "postman" | "openapi" | "openapi-yaml",
  ) => void;
  newBlankRequest: () => void;
  newCollection: () => void;
  collectionSettings: (id: string) => void;
  deleteCollection: (summary: CollectionSummary) => void;
  newFolder: (collectionId: string) => void;
  renameFolder: (collectionId: string, folder: FolderItem) => void;
  deleteFolder: (collectionId: string, folder: FolderItem) => void;
  renameRequest: (summary: RequestSummary) => void;
  duplicateRequest: (summary: RequestSummary) => void;
  duplicateRequestTo?: (summary: RequestSummary) => void;
  moveRequest?: (summary: RequestSummary) => void;
  transferRequest?: (input: {
    requestId: string;
    sourceCollectionId: string;
    targetCollectionId: string;
    targetFolder: string | null;
    targetRequestId?: string;
    side?: "before" | "after";
  }) => void;
  copyRequest?: (summary: RequestSummary, format: "url" | "curl") => void;
  generateRequestCode?: (summary: RequestSummary) => void;
  deleteRequest: (summary: RequestSummary) => void;
  openHistory: (entry: HistoryEntry) => void;
  deleteHistory: (id: string) => void;
  clearHistory: () => void;
  openEnvironments: () => void;
  openImport: () => void;
  convertCollectionToLoad?: (
    summary: CollectionSummary,
    target: "k6" | "jmeter" | "loadrunner" | "k6-open",
  ) => void;
  convertRequestToLoad?: (
    summary: RequestSummary,
    target: "k6" | "jmeter" | "loadrunner" | "k6-open",
  ) => void;
  reorderRequests?: (
    collectionId: string,
    requestIds: string[],
    folder?: string | null,
    updateFolder?: boolean,
  ) => void;
}

interface SidebarProps {
  /** When false, only the icon rail is shown (collapsed right panel). */
  panelExpanded?: boolean;
  onExpand?: () => void;
  collections: CollectionSummary[] | null;
  details: Record<string, CollectionDetail | undefined>;
  expanded: Set<string>;
  history: HistoryEntry[] | null;
  activeRequestId: string | null;
  activeCollectionId?: string | null;
  activeEnvironmentId?: string | null;
  sessionVariables?: Record<string, string>;
  environmentVariables?: Record<string, string>;
  onLoadCollectionDetail?: (id: string) => Promise<CollectionDetail | null>;
  onCommitVariables?: (variables: Record<string, string>) => void;
  onExpandRunner?: (collection: CollectionDetail) => void;
  actions: SidebarActions;
}

type SidebarView = "collections" | "history" | "runner" | "settings";

const RAIL: { id: SidebarView | "environments"; label: string; icon: typeof Layers }[] = [
  { id: "collections", label: "Collections", icon: Layers },
  { id: "history", label: "History", icon: History },
  { id: "runner", label: "Runner", icon: Play },
  { id: "environments", label: "Environments", icon: Globe },
  { id: "settings", label: "Settings", icon: Settings },
];

export const Sidebar = memo(function Sidebar({
  panelExpanded = true,
  onExpand,
  collections,
  details,
  expanded,
  history,
  activeRequestId,
  activeCollectionId = null,
  activeEnvironmentId = null,
  sessionVariables = {},
  environmentVariables = {},
  onLoadCollectionDetail,
  onCommitVariables,
  onExpandRunner,
  actions,
}: SidebarProps) {
  const [view, setView] = useState<SidebarView>("collections");
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim().toLowerCase());

  const filteredHistory = useMemo(
    () =>
      (history ?? []).filter(
        (h) => !q || h.url.toLowerCase().includes(q) || h.method.toLowerCase() === q,
      ),
    [history, q],
  );

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-canvas">
      <nav
        aria-label="API Client views"
        className="flex w-40 shrink-0 flex-col items-center gap-4 border-r border-line bg-subtle/30 py-8"
      >
        {RAIL.map((item) => {
          const Icon = item.icon;
          const active = item.id === view;
          return (
            <button
              key={item.id}
              type="button"
              title={item.label}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              onClick={() => {
                if (item.id === "environments") {
                  actions.openEnvironments();
                  return;
                }
                if (!panelExpanded) onExpand?.();
                setView(item.id);
                setQuery("");
              }}
              className={cn(
                "flex size-28 items-center justify-center rounded-control transition-colors",
                active
                  ? "bg-canvas text-action shadow-xs"
                  : "text-secondary hover:bg-canvas/80 hover:text-primary",
                item.id === "runner" && !active && "text-emerald-600/80 dark:text-emerald-400/80",
                item.id === "runner" && active && "text-emerald-600 dark:text-emerald-400",
              )}
            >
              <Icon
                className={cn("size-14", item.id === "runner" && "fill-current/15")}
                strokeWidth={item.id === "runner" ? 2 : 1.75}
              />
            </button>
          );
        })}
      </nav>

      {panelExpanded ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex flex-col gap-4 border-b border-line px-10 py-6">
            <div className="flex items-center justify-between gap-6 min-h-22">
              <div className="flex min-w-0 items-center gap-4 text-[11px] text-secondary">
                <span className="truncate">Workspace</span>
                <ChevronRight className="size-10 shrink-0 opacity-50" />
                <span className="truncate font-medium text-primary">
                  {view === "collections"
                    ? "Collections"
                    : view === "history"
                      ? "History"
                      : view === "runner"
                        ? "Runner"
                        : "Settings"}
                </span>
              </div>

              {view === "collections" ? (
                <div className="flex shrink-0 items-center gap-4">
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      className="inline-flex h-20 items-center justify-center gap-3 rounded-control border border-line bg-canvas px-6 text-[11px] font-medium text-primary hover:bg-subtle cursor-pointer"
                      title="Create new collection or request"
                    >
                      <Plus className="size-11" />
                      <span>New</span>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-180 text-caption">
                      <DropdownMenuItem onClick={actions.newCollection}>
                        <FolderPlus className="mr-6 size-12" /> Collection
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={actions.newBlankRequest}>
                        <Plus className="mr-6 size-12" /> Request
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  <Button
                    variant="outline"
                    size="xs"
                    className="h-20 gap-3 px-6 text-[11px]"
                    onClick={actions.openImport}
                    title="Import collections (Postman, OpenAPI, Insomnia, Hoppscotch, HAR, cURL)"
                  >
                    <Import className="size-11" />
                    <span>Import</span>
                  </Button>
                </div>
              ) : view === "history" ? (
                <Button
                  variant="outline"
                  size="xs"
                  className="h-20 gap-3 px-6 text-[11px]"
                  onClick={actions.clearHistory}
                  disabled={!history?.length}
                >
                  <Trash2 className="size-11" />
                  <span>Clear</span>
                </Button>
              ) : null}
            </div>

            {view !== "settings" && view !== "runner" && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-0 top-1/2 size-12 -translate-y-1/2 text-secondary/70" />
                <Input
                  id="api-client-sidebar-search"
                  name="api-client-sidebar-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search"
                  aria-label="Search collections and history"
                  className="h-22 border-0 bg-transparent pl-18 pr-4 text-[11.5px] shadow-none focus-visible:ring-0"
                />
              </div>
            )}
          </div>

          {view === "runner" ? (
            <SidebarRunnerPanel
              collections={collections}
              details={details}
              activeCollectionId={activeCollectionId}
              activeEnvironmentId={activeEnvironmentId}
              sessionVariables={sessionVariables}
              environmentVariables={environmentVariables}
              onLoadCollectionDetail={onLoadCollectionDetail ?? (async () => null)}
              onCommitVariables={onCommitVariables}
              onExpandDialog={onExpandRunner}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-6 py-6 [scrollbar-width:thin]">
              {view === "settings" ? (
                <SidebarSettingsPanel />
              ) : view === "collections" ? (
                collections === null ? (
                  <Loading />
                ) : collections.length === 0 ? (
                  <CollectionsEmptyState
                    onAdd={actions.newCollection}
                    onImport={actions.openImport}
                  />
                ) : (
                  collections.map((c) => (
                    <CollectionNode
                      key={c.id}
                      summary={c}
                      detail={details[c.id]}
                      open={expanded.has(c.id) || q.length > 0}
                      query={q}
                      activeRequestId={activeRequestId}
                      actions={actions}
                    />
                  ))
                )
              ) : history === null ? (
                <Loading />
              ) : filteredHistory.length === 0 ? (
                <Empty text={q ? "Nothing matches." : "Requests you send show up here."} />
              ) : (
                filteredHistory.map((h) => <HistoryRow key={h.id} entry={h} actions={actions} />)
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
});

function SidebarSettingsPanel() {
  const { settings, updateSettings, resetSettings } = useFontSettings();
  const [previewOpen, setPreviewOpen] = useState(false);
  const routingVisibility = useSyncExternalStore(
    subscribeToolbarRoutingVisibility,
    loadToolbarRoutingVisibility,
    () => "active" as ToolbarRoutingVisibility,
  );

  const monoItems = useMemo(() => MONO_FONTS.map((f) => ({ value: f.id, label: f.name })), []);
  const sansItems = useMemo(() => SANS_FONTS.map((f) => ({ value: f.id, label: f.name })), []);

  const isDefault =
    settings.monoFontId === DEFAULT_FONT_SETTINGS.monoFontId &&
    settings.sansFontId === DEFAULT_FONT_SETTINGS.sansFontId &&
    settings.editorFontSize === DEFAULT_FONT_SETTINGS.editorFontSize &&
    settings.ligatures === DEFAULT_FONT_SETTINGS.ligatures;

  return (
    <div className="flex flex-col gap-16 px-6 py-6">
      <div className="flex flex-col gap-12">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-6 text-[11px] font-semibold uppercase tracking-wider text-secondary">
            <Type className="size-12" />
            <span>Typography</span>
          </span>
          <button
            type="button"
            disabled={isDefault}
            onClick={resetSettings}
            className="inline-flex cursor-pointer items-center gap-4 rounded px-4 py-2 text-[11px] font-medium text-secondary transition-colors hover:bg-subtle hover:text-primary disabled:pointer-events-none disabled:opacity-40"
            title="Reset typography to defaults"
          >
            <RotateCcw className="size-11" />
            <span>Reset</span>
          </button>
        </div>

        <div className="flex flex-col gap-5">
          <span className="text-caption font-medium text-primary">Editor Font</span>
          <UiSdkSelect
            value={settings.monoFontId}
            items={monoItems}
            onValueChange={(val) => updateSettings({ monoFontId: val })}
          >
            <UiSdkSelectTrigger className="h-30 w-full bg-field text-caption">
              <UiSdkSelectValue placeholder="Select monospace font" />
            </UiSdkSelectTrigger>
            <UiSdkSelectContent align="end" side="bottom" className="w-260">
              {MONO_FONTS.map((font) => (
                <UiSdkSelectItem key={font.id} value={font.id} label={font.name}>
                  <span style={{ fontFamily: font.family }}>{font.name}</span>
                </UiSdkSelectItem>
              ))}
            </UiSdkSelectContent>
          </UiSdkSelect>
        </div>

        <div className="flex flex-col gap-5">
          <span className="text-caption font-medium text-primary">Interface Font</span>
          <UiSdkSelect
            value={settings.sansFontId}
            items={sansItems}
            onValueChange={(val) => updateSettings({ sansFontId: val })}
          >
            <UiSdkSelectTrigger className="h-30 w-full bg-field text-caption">
              <UiSdkSelectValue placeholder="Select UI font" />
            </UiSdkSelectTrigger>
            <UiSdkSelectContent align="end" side="bottom" className="w-260">
              {SANS_FONTS.map((font) => (
                <UiSdkSelectItem key={font.id} value={font.id} label={font.name}>
                  <span style={{ fontFamily: font.family }}>{font.name}</span>
                </UiSdkSelectItem>
              ))}
            </UiSdkSelectContent>
          </UiSdkSelect>
        </div>

        <div className="flex flex-col gap-6">
          <div className="flex items-center justify-between">
            <span className="text-caption font-medium text-primary">Editor Size</span>
            <span className="font-mono text-caption font-semibold tabular-nums text-primary">
              {settings.editorFontSize}px
            </span>
          </div>
          <div className="grid grid-cols-6 gap-3 rounded-control border border-line/70 bg-subtle/40 p-3">
            {FONT_SIZES.map((size) => {
              const selected = settings.editorFontSize === size;
              return (
                <button
                  key={size}
                  type="button"
                  onClick={() => updateSettings({ editorFontSize: size })}
                  className={cn(
                    "cursor-pointer rounded-control py-4 font-mono text-[11px] transition-colors",
                    selected
                      ? "bg-action font-semibold text-on-action shadow-xs"
                      : "text-secondary hover:bg-canvas hover:text-primary",
                  )}
                >
                  {size}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-8 rounded-control border border-line/70 bg-subtle/30 px-10 py-8">
          <div className="flex flex-col gap-1">
            <span className="text-caption font-medium text-primary">Ligatures</span>
            <span className="font-mono text-[10.5px] text-secondary">!= &gt;= =&gt; ===</span>
          </div>
          <Switch
            checked={settings.ligatures}
            onCheckedChange={(checked) => updateSettings({ ligatures: checked })}
            aria-label="Toggle programming ligatures"
          />
        </div>

        <Button
          variant="outline"
          size="xs"
          onClick={() => setPreviewOpen(true)}
          className="h-28 w-full justify-center gap-6 text-caption"
        >
          <Type className="size-12" />
          <span>Open Live Font Preview</span>
        </Button>
      </div>

      <div className="flex flex-col gap-10 border-t border-line/70 pt-14">
        <span className="flex items-center gap-6 text-[11px] font-semibold uppercase tracking-wider text-secondary">
          <Globe className="size-12" />
          <span>Proxy / Tunnel</span>
        </span>
        <div className="flex flex-col gap-5">
          <span className="text-caption font-medium text-primary">Toolbar routing button</span>
          <UiSdkSelect
            value={routingVisibility}
            items={[
              { value: "active", label: "Only when active" },
              { value: "always", label: "Always show" },
              { value: "hidden", label: "Hidden (Settings only)" },
            ]}
            onValueChange={(val) => {
              if (val === "active" || val === "always" || val === "hidden") {
                saveToolbarRoutingVisibility(val);
              }
            }}
          >
            <UiSdkSelectTrigger className="h-30 w-full bg-field text-caption">
              <UiSdkSelectValue placeholder="Only when active" />
            </UiSdkSelectTrigger>
            <UiSdkSelectContent align="end" side="bottom" className="w-260">
              <UiSdkSelectItem value="active" label="Only when active">
                <div className="flex flex-col text-left">
                  <span className="font-medium text-primary">Only when active</span>
                  <span className="text-[11px] text-secondary">
                    Show pill when a tunnel or proxy is used
                  </span>
                </div>
              </UiSdkSelectItem>
              <UiSdkSelectItem value="always" label="Always show">
                <div className="flex flex-col text-left">
                  <span className="font-medium text-primary">Always show</span>
                  <span className="text-[11px] text-secondary">
                    Keep routing selector visible in send bar
                  </span>
                </div>
              </UiSdkSelectItem>
              <UiSdkSelectItem value="hidden" label="Hidden (Settings only)">
                <div className="flex flex-col text-left">
                  <span className="font-medium text-primary">Hidden (Settings only)</span>
                  <span className="text-[11px] text-secondary">
                    Manage in request &amp; collection Settings
                  </span>
                </div>
              </UiSdkSelectItem>
            </UiSdkSelectContent>
          </UiSdkSelect>
          <span className="text-[11px] text-secondary">
            Per-request overrides sit in the request Settings tab; collection defaults live in
            Collection Settings.
          </span>
        </div>
      </div>

      <FontSettingsDialog open={previewOpen} onOpenChange={setPreviewOpen} />
    </div>
  );
}

function Loading() {
  return (
    <div className="flex justify-center p-16">
      <Loader2 className="size-14 animate-spin text-secondary" />
    </div>
  );
}

function Empty({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-8 px-12 py-24 text-center text-caption text-secondary">
      <span>{text}</span>
      {action}
    </div>
  );
}

function EmptyBoxIllustration({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 100 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("w-24 h-20 text-secondary/40", className)}
    >
      {/* Background soft circular glow/pedestal */}
      <ellipse
        cx="50"
        cy="38"
        rx="28"
        ry="18"
        className="stroke-line/60"
        strokeWidth="1.2"
        strokeDasharray="3 3"
      />
      {/* Box back flap */}
      <polygon
        points="32,24 50,14 68,24 50,30"
        className="fill-subtle/50 stroke-line"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Left open flap */}
      <polygon
        points="26,35 32,24 50,30 40,40"
        className="fill-canvas stroke-line"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Right open flap */}
      <polygon
        points="74,35 68,24 50,30 60,40"
        className="fill-canvas stroke-line"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Main box front & body */}
      <polygon
        points="26,35 50,42 74,35 70,58 50,65 30,58"
        className="fill-canvas stroke-primary/70"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      {/* Center seam */}
      <line x1="50" y1="42" x2="50" y2="65" className="stroke-line" strokeWidth="1.2" />
      {/* Label on front left */}
      <rect
        x="33"
        y="47"
        width="12"
        height="7"
        rx="1"
        className="stroke-line fill-subtle/40"
        strokeWidth="1"
      />
      <line
        x1="35"
        y1="50"
        x2="41"
        y2="50"
        className="stroke-secondary/50"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
      <line
        x1="35"
        y1="52.5"
        x2="39"
        y2="52.5"
        className="stroke-secondary/50"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
      {/* Ground shadow line */}
      <line
        x1="22"
        y1="65"
        x2="78"
        y2="65"
        className="stroke-line/60"
        strokeWidth="1"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CollectionsEmptyState({ onAdd, onImport }: { onAdd: () => void; onImport?: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-[16px] py-[32px] text-center font-[family-name:var(--font-geist)] select-none animate-in fade-in duration-200">
      <EmptyBoxIllustration className="mb-[12px] h-[56px] w-[70px]" />
      <div className="mb-[16px] flex flex-col items-center gap-[4px]">
        <h4 className="text-[14px] leading-[20px] font-semibold text-primary">
          Collections are empty
        </h4>
        <p className="text-[13px] leading-[18px] text-secondary">
          Import or create a collection
        </p>
      </div>

      <div className="flex w-full max-w-[176px] flex-col items-center gap-[8px]">
        <Button
          variant="default"
          size="md"
          className="w-full"
          aria-label="Import collection"
          onClick={onImport || onAdd}
        >
          <Import className="size-[15px]" aria-hidden="true" />
          <span>Import</span>
        </Button>
        <Button
          variant="outline"
          size="md"
          className="w-full border-line bg-canvas text-primary hover:bg-subtle hover:text-primary"
          aria-label="Add new collection"
          onClick={onAdd}
        >
          <Plus className="size-[15px]" aria-hidden="true" />
          <span>Add new</span>
        </Button>
      </div>
    </div>
  );
}

const CollectionNode = memo(function CollectionNode({
  summary,
  detail,
  open,
  query,
  activeRequestId,
  actions,
}: {
  summary: CollectionSummary;
  detail: CollectionDetail | undefined;
  open: boolean;
  query: string;
  activeRequestId: string | null;
  actions: SidebarActions;
}) {
  const writable = summary.access !== "read";
  const [collectionDragOver, setCollectionDragOver] = useState(false);
  const { roots, byFolder, folders } = useMemo(() => {
    const requests = (detail?.requests ?? []).filter(
      (r) => !query || r.name.toLowerCase().includes(query) || r.url.toLowerCase().includes(query),
    );
    const folderList = detail?.content.folders ?? [];
    const known = new Set(folderList.map((f) => f.id));
    const grouped = new Map<string, RequestSummary[]>();
    const rootList: RequestSummary[] = [];
    for (const r of requests) {
      if (r.folder && known.has(r.folder))
        grouped.set(r.folder, [...(grouped.get(r.folder) ?? []), r]);
      else rootList.push(r);
    }
    return { roots: rootList, byFolder: grouped, folders: folderList };
  }, [detail, query]);

  if (
    query &&
    detail &&
    roots.length === 0 &&
    byFolder.size === 0 &&
    !summary.name.toLowerCase().includes(query)
  ) {
    return null;
  }

  const handleReorderRoots = useCallback(
    (draggedId: string, targetId: string, side: "before" | "after") => {
      const allRequests = detail?.requests ?? [];
      const draggedReq = allRequests.find((r) => r.id === draggedId);
      if (!draggedReq) return;

      const currentRoots = roots.filter((r) => r.id !== draggedId);
      const targetIndex = currentRoots.findIndex((r) => r.id === targetId);
      if (targetIndex === -1) return;

      const insertIndex = side === "before" ? targetIndex : targetIndex + 1;
      const updatedRoots = [
        ...currentRoots.slice(0, insertIndex),
        { ...draggedReq, folder: null },
        ...currentRoots.slice(insertIndex),
      ];
      const newIds = updatedRoots.map((r) => r.id);
      actions.reorderRequests?.(summary.id, newIds, null, draggedReq.folder !== null);
    },
    [detail?.requests, roots, actions, summary.id],
  );

  const handleDropOnCollection = useCallback(
    (e: React.DragEvent) => {
      if (!writable) return;
      e.preventDefault();
      e.stopPropagation();
      setCollectionDragOver(false);
      try {
        const raw = e.dataTransfer.getData("application/json");
        if (!raw) return;
        const data = JSON.parse(raw) as {
          requestId?: string;
          collectionId?: string;
          folder?: string | null;
        };
        if (!data.requestId || !data.collectionId) return;
        if (data.collectionId === summary.id && (data.folder ?? null) === null) return;
        if (data.collectionId === summary.id) {
          const existingIds = roots.map((r) => r.id).filter((id) => id !== data.requestId);
          actions.reorderRequests?.(summary.id, [...existingIds, data.requestId], null, true);
        } else {
          actions.transferRequest?.({
            requestId: data.requestId,
            sourceCollectionId: data.collectionId,
            targetCollectionId: summary.id,
            targetFolder: null,
          });
        }
      } catch {
        // ignore invalid drag payload
      }
    },
    [writable, summary.id, roots, actions],
  );

  return (
    <div className="flex flex-col">
      <div
        onDragOver={(e) => {
          if (!writable) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setCollectionDragOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setCollectionDragOver(false);
          }
        }}
        onDrop={handleDropOnCollection}
        className={cn(
          "group flex items-center rounded-control transition-colors",
          collectionDragOver ? "bg-action/10 ring-1 ring-action" : "hover:bg-subtle/60",
        )}
      >
        <button
          type="button"
          onClick={() => actions.toggleCollection(summary.id)}
          className="flex min-w-0 flex-1 items-center gap-6 px-6 py-6 text-left"
        >
          <ChevronRight
            className={cn(
              "size-12 shrink-0 text-secondary transition-transform",
              open && "rotate-90",
            )}
            style={{ transition: "transform 150ms cubic-bezier(0.4, 0, 0.2, 1)" }}
          />
          <Folder className="size-13 shrink-0 text-secondary" strokeWidth={1.75} />
          <span className="truncate text-[12px] font-medium text-primary">{summary.name}</span>
          {summary.team_access !== "none" && (
            <Users
              className="size-11 shrink-0 text-secondary"
              aria-label={`Shared with team (${summary.team_access})`}
            />
          )}
        </button>
        <RowMenu contentClassName="w-220">
          {writable && (
            <DropdownMenuItem onClick={() => actions.newRequest(summary.id, null)}>
              <FilePlus className="mr-8 size-13 text-secondary" />
              <span>New Request</span>
              <kbd className="ml-auto flex h-16 min-w-16 items-center justify-center rounded border border-line bg-subtle/60 px-4 font-mono text-[10px] text-secondary">
                R
              </kbd>
            </DropdownMenuItem>
          )}
          {writable && (
            <DropdownMenuItem
              onClick={() => (actions.newGraphqlRequest ?? actions.newRequest)(summary.id, null)}
            >
              <Hexagon className="mr-8 size-13 text-pink-500" />
              <span>New GraphQL Request</span>
              <kbd className="ml-auto flex h-16 min-w-16 items-center justify-center rounded border border-line bg-subtle/60 px-4 font-mono text-[10px] text-secondary">
                G
              </kbd>
            </DropdownMenuItem>
          )}
          {writable && (
            <DropdownMenuItem onClick={() => actions.newFolder(summary.id)}>
              <FolderPlus className="mr-8 size-13 text-secondary" />
              <span>New Folder</span>
              <kbd className="ml-auto flex h-16 min-w-16 items-center justify-center rounded border border-line bg-subtle/60 px-4 font-mono text-[10px] text-secondary">
                N
              </kbd>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => actions.runCollection?.(summary)}>
            <Play className="mr-8 size-13 text-emerald-500" />
            <span>Run collection</span>
            <kbd className="ml-auto flex h-16 min-w-16 items-center justify-center rounded border border-line bg-subtle/60 px-4 font-mono text-[10px] text-secondary">
              T
            </kbd>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => actions.openDocumentation?.(summary)}>
            <BookOpen className="mr-8 size-13 text-secondary" />
            <span>Documentation</span>
            <kbd className="ml-auto flex h-16 min-w-16 items-center justify-center rounded border border-line bg-subtle/60 px-4 font-mono text-[10px] text-secondary">
              I
            </kbd>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => actions.configureMockServer?.(summary)}>
            <Server className="mr-8 size-13 text-secondary" />
            <span>Configure Mock Server</span>
            <kbd className="ml-auto flex h-16 min-w-16 items-center justify-center rounded border border-line bg-subtle/60 px-4 font-mono text-[10px] text-secondary">
              M
            </kbd>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {writable && (
            <DropdownMenuItem onClick={() => actions.renameCollection?.(summary)}>
              <Pencil className="mr-8 size-13 text-secondary" />
              <span>Edit</span>
              <kbd className="ml-auto flex h-16 min-w-16 items-center justify-center rounded border border-line bg-subtle/60 px-4 font-mono text-[10px] text-secondary">
                E
              </kbd>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => actions.duplicateCollection?.(summary)}>
            <Copy className="mr-8 size-13 text-secondary" />
            <span>Duplicate</span>
            <kbd className="ml-auto flex h-16 min-w-16 items-center justify-center rounded border border-line bg-subtle/60 px-4 font-mono text-[10px] text-secondary">
              D
            </kbd>
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Download className="mr-8 size-13 text-secondary" />
              <span>Export collection</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent side="bottom">
              <DropdownMenuItem onClick={() => actions.exportCollection?.(summary, "tester")}>
                Tester collection (.json)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => actions.exportCollection?.(summary, "postman")}>
                Postman v2.1 (.json)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => actions.exportCollection?.(summary, "openapi")}>
                OpenAPI 3.0 (.json)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => actions.exportCollection?.(summary, "openapi-yaml")}>
                OpenAPI 3.0 (.yaml)
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Play className="mr-8 size-13 text-secondary" />
              <span>Convert to Load Script</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent side="bottom">
              <DropdownMenuItem
                onClick={() => actions.convertCollectionToLoad?.(summary, "k6-open")}
              >
                Send to Load Testing (k6)
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => actions.convertCollectionToLoad?.(summary, "k6")}>
                k6 (.js)
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => actions.convertCollectionToLoad?.(summary, "jmeter")}
              >
                JMeter (.jmx)
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => actions.convertCollectionToLoad?.(summary, "loadrunner")}
              >
                LoadRunner (.c)
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onClick={() => actions.collectionSettings(summary.id)}>
            <SlidersHorizontal className="mr-8 size-13 text-secondary" />
            <span>Properties</span>
            <kbd className="ml-auto flex h-16 min-w-16 items-center justify-center rounded border border-line bg-subtle/60 px-4 font-mono text-[10px] text-secondary">
              P
            </kbd>
          </DropdownMenuItem>
          {summary.can_manage && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => actions.deleteCollection(summary)}
                className="text-rose-600 dark:text-rose-400 focus:text-rose-600"
              >
                <Trash2 className="mr-8 size-13" />
                <span>Delete</span>
                <kbd className="ml-auto flex h-16 min-w-16 items-center justify-center rounded border border-line bg-subtle/60 px-4 font-mono text-[10px] text-secondary">
                  ⌫
                </kbd>
              </DropdownMenuItem>
            </>
          )}
        </RowMenu>
      </div>

      {open && (
        <div className="ml-14 flex flex-col border-l border-line pl-4">
          {!detail ? (
            <div className="px-8 py-4">
              <Loader2 className="size-12 animate-spin text-secondary" />
            </div>
          ) : (
            <>
              {folders.map((f) => {
                const items = byFolder.get(f.id) ?? [];
                if (query && items.length === 0) return null;
                return (
                  <FolderNode
                    key={f.id}
                    folder={f}
                    collectionId={summary.id}
                    requests={items}
                    writable={writable}
                    activeRequestId={activeRequestId}
                    actions={actions}
                  />
                );
              })}
              {roots.map((r) => (
                <RequestRow
                  key={r.id}
                  summary={r}
                  active={r.id === activeRequestId}
                  writable={writable}
                  actions={actions}
                  onReorder={handleReorderRoots}
                />
              ))}
              {detail.requests.length === 0 && (
                <button
                  type="button"
                  disabled={!writable}
                  onClick={() => actions.newRequest(summary.id, null)}
                  className="px-8 py-4 text-left text-caption text-secondary hover:text-primary disabled:hover:text-secondary"
                >
                  {writable ? "+ Add a request" : "No requests"}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
});

function FolderNode({
  folder,
  collectionId,
  requests,
  writable,
  activeRequestId,
  actions,
}: {
  folder: FolderItem;
  collectionId: string;
  requests: RequestSummary[];
  writable: boolean;
  activeRequestId: string | null;
  actions: SidebarActions;
}) {
  const [open, setOpen] = useState(true);
  const [folderDragOver, setFolderDragOver] = useState(false);

  const handleReorderFolderRequests = useCallback(
    (draggedId: string, targetId: string, side: "before" | "after") => {
      const currentList = requests.filter((r) => r.id !== draggedId);
      const targetIndex = currentList.findIndex((r) => r.id === targetId);
      if (targetIndex === -1) return;

      const insertIndex = side === "before" ? targetIndex : targetIndex + 1;
      const updatedList = [
        ...currentList.slice(0, insertIndex),
        { id: draggedId } as RequestSummary,
        ...currentList.slice(insertIndex),
      ];
      const newIds = updatedList.map((r) => r.id);
      actions.reorderRequests?.(collectionId, newIds, folder.id, true);
    },
    [requests, actions, collectionId, folder.id],
  );

  const handleDropOnFolder = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setFolderDragOver(false);
      try {
        const raw = e.dataTransfer.getData("application/json");
        if (!raw) return;
        const data = JSON.parse(raw) as {
          requestId?: string;
          collectionId?: string;
          folder?: string | null;
        };
        if (!data.requestId || !data.collectionId) return;
        if (data.collectionId === collectionId) {
          if (data.folder === folder.id) return;
          const existingIds = requests.map((r) => r.id).filter((id) => id !== data.requestId);
          actions.reorderRequests?.(collectionId, [...existingIds, data.requestId], folder.id, true);
        } else {
          actions.transferRequest?.({
            requestId: data.requestId,
            sourceCollectionId: data.collectionId,
            targetCollectionId: collectionId,
            targetFolder: folder.id,
          });
        }
        setOpen(true);
      } catch {}
    },
    [collectionId, folder.id, requests, actions],
  );

  return (
    <div className="flex flex-col">
      <div
        onDragOver={(e) => {
          if (!writable) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setFolderDragOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setFolderDragOver(false);
          }
        }}
        onDrop={handleDropOnFolder}
        className={cn(
          "group flex items-center rounded-control transition-colors",
          folderDragOver ? "bg-action/10 ring-1 ring-action" : "hover:bg-subtle/60",
        )}
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-4 px-4 py-4 text-left"
        >
          <ChevronRight
            className={cn(
              "size-11 shrink-0 text-secondary transition-transform",
              open && "rotate-90",
            )}
          />
          <Folder className="size-12 shrink-0 text-secondary" strokeWidth={1.75} />
          <span className="truncate text-[12px] text-primary">{folder.name}</span>
        </button>
        {writable && (
          <RowMenu>
            <DropdownMenuItem onClick={() => actions.newRequest(collectionId, folder.id)}>
              <Plus className="mr-6 size-12" /> Add request
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => actions.renameFolder(collectionId, folder)}>
              <Pencil className="mr-6 size-12" /> Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => actions.deleteFolder(collectionId, folder)}
              className="text-[#B42318]"
            >
              <Trash2 className="mr-6 size-12" /> Delete folder
            </DropdownMenuItem>
          </RowMenu>
        )}
      </div>
      {open && (
        <div className="ml-10 flex flex-col border-l border-line pl-4">
          {requests.map((r) => (
            <RequestRow
              key={r.id}
              summary={r}
              active={r.id === activeRequestId}
              writable={writable}
              actions={actions}
              onReorder={handleReorderFolderRequests}
            />
          ))}
          {requests.length === 0 && (
            <span className="px-8 py-3 text-caption text-secondary">Empty</span>
          )}
        </div>
      )}
    </div>
  );
}

const RequestRow = memo(function RequestRow({
  summary,
  active,
  writable,
  actions,
  onReorder,
}: {
  summary: RequestSummary;
  active: boolean;
  writable: boolean;
  actions: SidebarActions;
  onReorder?: (draggedId: string, targetId: string, side: "before" | "after") => void;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [dropSide, setDropSide] = useState<"before" | "after" | null>(null);

  return (
    <div
      draggable={writable}
      onDragStart={(e) => {
        if (!writable) return;
        setIsDragging(true);
        e.dataTransfer.setData(
          "application/json",
          JSON.stringify({
            requestId: summary.id,
            collectionId: summary.collection_id,
            folder: summary.folder,
          }),
        );
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragEnd={() => {
        setIsDragging(false);
        setDropSide(null);
      }}
      onDragOver={(e) => {
        if (!writable) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        const rect = e.currentTarget.getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        setDropSide(e.clientY < mid ? "before" : "after");
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setDropSide(null);
        }
      }}
      onDrop={(e) => {
        if (!writable) return;
        e.preventDefault();
        e.stopPropagation();
        const side = dropSide;
        setDropSide(null);
        try {
          const raw = e.dataTransfer.getData("application/json");
          if (!raw) return;
          const data = JSON.parse(raw) as {
            requestId?: string;
            collectionId?: string;
          };
          if (!data.requestId || !data.collectionId) return;
          if (data.requestId === summary.id) return;
          if (data.collectionId !== summary.collection_id) {
            actions.transferRequest?.({
              requestId: data.requestId,
              sourceCollectionId: data.collectionId,
              targetCollectionId: summary.collection_id,
              targetFolder: summary.folder,
              targetRequestId: summary.id,
              side: side ?? "before",
            });
            return;
          }
          onReorder?.(data.requestId, summary.id, side ?? "before");
        } catch {}
      }}
      className={cn(
        "group relative flex items-center rounded-control transition-colors",
        active ? "bg-subtle" : "hover:bg-subtle/60",
        isDragging && "opacity-40 bg-subtle/50",
      )}
    >
      {/* Drop indicator lines */}
      {dropSide === "before" && (
        <div className="absolute -top-px left-0 right-0 h-[2px] bg-primary z-20 pointer-events-none rounded-full" />
      )}
      {dropSide === "after" && (
        <div className="absolute -bottom-px left-0 right-0 h-[2px] bg-primary z-20 pointer-events-none rounded-full" />
      )}

      {writable && (
        <span
          className="flex h-full items-center pl-4 pr-1 text-secondary/40 opacity-0 group-hover:opacity-100 transition-opacity cursor-grab active:cursor-grabbing select-none"
          title="Drag to reorder sequence"
        >
          <GripVertical className="size-11" />
        </span>
      )}

      <button
        type="button"
        onClick={() => actions.openRequest(summary)}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-6 py-4 text-left",
          writable ? "px-2" : "px-6",
        )}
        title={summary.url}
      >
        <span
          className={cn(
            "w-48 shrink-0 font-mono text-caption font-semibold",
            METHOD_COLORS[summary.method],
          )}
        >
          {summary.method === "DELETE"
            ? "DEL"
            : summary.method === "OPTIONS"
              ? "OPT"
              : summary.method}
        </span>
        <span
          className={cn(
            "truncate text-[12px]",
            active ? "font-medium text-primary" : "text-primary/90",
          )}
        >
          {summary.name}
        </span>
      </button>
      <RowMenu>
        {writable && (
          <DropdownMenuItem onClick={() => actions.renameRequest(summary)}>
            <Pencil className="mr-6 size-12" /> Rename
          </DropdownMenuItem>
        )}
        {writable && (
          <DropdownMenuItem onClick={() => actions.duplicateRequest(summary)}>
            <Copy className="mr-6 size-12" /> Clone
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => actions.duplicateRequestTo?.(summary)}>
          <Copy className="mr-6 size-12" /> Duplicate to...
        </DropdownMenuItem>
        {writable && (
          <DropdownMenuItem onClick={() => actions.moveRequest?.(summary)}>
            <FolderInput className="mr-6 size-12" /> Move to...
          </DropdownMenuItem>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Copy className="mr-6 size-12" /> Copy
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent side="bottom">
            <DropdownMenuItem onClick={() => actions.copyRequest?.(summary, "url")}>
              Copy URL
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => actions.copyRequest?.(summary, "curl")}>
              Copy as cURL
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onClick={() => actions.generateRequestCode?.(summary)}>
          <Code2 className="mr-6 size-12" /> Generate Code
        </DropdownMenuItem>
        {writable && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Play className="mr-6 size-12" /> Convert to Load Script
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent side="bottom">
              <DropdownMenuItem onClick={() => actions.convertRequestToLoad?.(summary, "k6-open")}>
                Send to Load Testing (k6)
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => actions.convertRequestToLoad?.(summary, "k6")}>
                k6 (.js)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => actions.convertRequestToLoad?.(summary, "jmeter")}>
                JMeter (.jmx)
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => actions.convertRequestToLoad?.(summary, "loadrunner")}
              >
                LoadRunner (.c)
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        {writable && <DropdownMenuSeparator />}
        {writable && (
          <DropdownMenuItem
            onClick={() => actions.deleteRequest(summary)}
            className="text-[#B42318]"
          >
            <Trash2 className="mr-6 size-12" /> Delete
          </DropdownMenuItem>
        )}
      </RowMenu>
    </div>
  );
});

const HistoryRow = memo(function HistoryRow({
  entry,
  actions,
}: {
  entry: HistoryEntry;
  actions: SidebarActions;
}) {
  let path = entry.url;
  try {
    const u = new URL(entry.url);
    path = `${u.host}${u.pathname}${u.search}`;
  } catch {
    // keep raw
  }
  return (
    <div className="group flex items-center rounded-control hover:bg-subtle/60">
      <button
        type="button"
        onClick={() => actions.openHistory(entry)}
        className="flex min-w-0 flex-1 flex-col gap-1 px-6 py-5 text-left"
        title={entry.url}
      >
        <span className="flex items-center gap-6">
          <span
            className={cn(
              "w-52 shrink-0 font-mono text-caption font-semibold",
              METHOD_COLORS[entry.method],
            )}
          >
            {entry.method === "DELETE" ? "DEL" : entry.method === "OPTIONS" ? "OPT" : entry.method}
          </span>
          <span className="truncate font-mono text-[12px] text-primary">{path}</span>
        </span>
        <span className="flex items-center gap-6 pl-58 text-caption text-secondary">
          {entry.status ? (
            <span
              className={cn("font-mono font-semibold", STATUS_TEXT[statusVariant(entry.status)])}
            >
              {entry.status}
            </span>
          ) : (
            <span className="font-mono font-semibold text-[#B42318]">
              {entry.error_code ?? "ERR"}
            </span>
          )}
          <span className="tabular-nums">{formatDuration(entry.duration_ms)}</span>
          <span>{relativeTime(entry.created_at)}</span>
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon-xs"
        className="mr-4 opacity-0 group-hover:opacity-100"
        title="Remove from history"
        onClick={() => actions.deleteHistory(entry.id)}
      >
        <Trash2 />
      </Button>
    </div>
  );
});

function RowMenu({
  children,
  contentClassName,
}: {
  children: React.ReactNode;
  contentClassName?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="mr-2 flex size-20 items-center justify-center rounded-control text-secondary opacity-0 hover:bg-line/60 hover:text-primary group-hover:opacity-100 aria-expanded:opacity-100"
        title="More actions"
      >
        <MoreHorizontal className="size-13" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cn("w-180 text-caption", contentClassName)}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
