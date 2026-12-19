import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  FileCode2,
  Flag,
  Layers,
  LayoutGrid,
  List,
  Package,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useServerChanges } from "@/api/live-sync";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { toast } from "@/components/ui/sonner";
import { K8sFlagsPopupModal } from "@/features/k8s-flags";
import { AppLayout } from "../../../shell/app-layout";
import {
  type CustomToolSummary,
  createCustomTool,
  fetchCustomTools,
  importToolManifest,
  type ToolManifest,
} from "../api";
import {
  AVAILABLE_LIBRARY_COUNT,
  type AvailableToolItem,
  AvailableToolsTab,
} from "./available-tools-tab";
import { BentoToolsTab } from "./bento-tools-tab";
import { CreateToolModal } from "./create-tool-modal";
import { MarimoNotebooksTab } from "./marimo-notebooks-tab";
import { capabilitiesFromManifest, PackageConsentModal } from "./package-consent-modal";
import { PackagesTab } from "./packages-tab";
import { PlatformToolsTab } from "./platform-tools-tab";
import { PluginsTab } from "./plugins-tab";
import { PrivateToolsTab } from "./private-tools-tab";
import { ToolModalRunner } from "./tool-modal-runner";
import { ToolSidePanel } from "./tool-side-panel";

/** A `tool.json` manifest from an uploaded file; older exports get an id and version. */
export function toManifest(parsed: any): ToolManifest {
  if (!parsed || typeof parsed !== "object" || !parsed.name) {
    throw new Error("A tool file needs at least a name.");
  }
  const slug =
    String(parsed.name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 62) || "custom-tool";
  return {
    $schema: parsed.$schema,
    id: parsed.id || slug,
    version: parsed.version || "1.0.0",
    name: String(parsed.name),
    description: parsed.description,
    icon: parsed.icon,
    gridColSpan: parsed.gridColSpan ?? parsed.grid_col_span,
    gridRowSpan: parsed.gridRowSpan ?? parsed.grid_row_span,
    defaultLaunchMode: parsed.defaultLaunchMode ?? parsed.default_launch_mode,
    layout: parsed.layout,
    backendScript: parsed.backendScript ?? parsed.backend_script,
    variables: parsed.variables,
  };
}

export function ToolsPage() {
  const navigate = useNavigate();
  const searchParams = useSearch({ strict: false }) as { team?: string; tab?: string } | undefined;
  const teamId = searchParams?.team;
  const initialTab =
    searchParams?.tab === "marimo" ||
    searchParams?.tab === "plugins" ||
    searchParams?.tab === "available" ||
    searchParams?.tab === "platform" ||
    searchParams?.tab === "packages"
      ? searchParams.tab
      : "private";
  const [activeTab, setActiveTab] = useState<
    "private" | "marimo" | "plugins" | "available" | "platform" | "packages"
  >(initialTab);
  const [marimoCount, setMarimoCount] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<"bento" | "directory">("bento");

  const [modalToolId, setModalToolId] = useState<string | null>(null);
  const [isK8sPopupOpen, setIsK8sPopupOpen] = useState(false);
  const [sidePanelToolId, setSidePanelToolId] = useState<string | null>(null);
  const [sideLibraryItem, setSideLibraryItem] = useState<AvailableToolItem | null>(null);
  const [search, setSearch] = useState("");
  const [tools, setTools] = useState<CustomToolSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [initialWidgetId, setInitialWidgetId] = useState<string | undefined>(undefined);
  const [pendingImport, setPendingImport] = useState<ToolManifest | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImportTool = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const parsed = JSON.parse(String(evt.target?.result || "{}"));
        if (!parsed || typeof parsed !== "object") {
          toast.error("Invalid tool file");
          return;
        }
        if (parsed.layout) {
          setPendingImport(toManifest(parsed));
          return;
        }
        toast.error("Invalid tool file: missing layout definition");
      } catch (err: any) {
        toast.error(`Import failed: ${err?.message || "Invalid JSON"}`);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const confirmImport = async () => {
    if (!pendingImport) return;
    setImportBusy(true);
    try {
      const created = await importToolManifest(pendingImport);
      toast.success(`Imported "${created.name}"`);
      setPendingImport(null);
      handleToolCreated(created.id);
    } catch (err: any) {
      toast.error(`Import failed: ${err?.message || "Failed"}`);
    } finally {
      setImportBusy(false);
    }
  };

  const handleQuickCreateTimeConverter = async () => {
    try {
      const result = await createCustomTool({
        name: "Global Timezone Converter",
        description:
          "Convert time across global zones with DST awareness, fractional offsets (+05:30), relative days, and interactive solar terminator world map.",
        icon: "clock",
        visibility: "private",
        gridColSpan: 3,
        gridRowSpan: 2,
        defaultLaunchMode: "modal",
        variables: {
          source_timezone: {
            type: "string",
            defaultValue: "UTC",
            description: "Default source IANA timezone",
          },
          target_timezone: {
            type: "string",
            defaultValue: "Asia/Kolkata",
            description: "Default target IANA timezone",
          },
        },
        layout: {
          id: "root_stack",
          type: "container",
          containerType: "stack",
          props: { direction: "vertical", gap: 16 },
          children: [
            {
              id: "time_converter_main",
              type: "widget",
              widgetId: "core.time-converter",
              title: "Timezone Converter",
              config: {
                defaultSourceZone: "UTC",
                defaultTargetZone: "Asia/Kolkata",
                default24Hour: false,
                showWorldMap: true,
              },
              inputBindings: {
                sourceTimezone: "$vars.source_timezone",
                targetTimezone: "$vars.target_timezone",
              },
              outputBindings: {},
            },
          ],
        },
      });
      toast.success("Timezone Converter tool added to your workspace");
      void loadTools();
      setModalToolId(result.id);
    } catch (err: any) {
      toast.error(`Failed to create quick tool: ${err?.message || "Unknown error"}`);
    }
  };

  const loadTools = async () => {
    setIsLoading(true);
    try {
      const data = await fetchCustomTools();
      setTools(data);
    } catch (err) {
      console.error("Failed to load tools", err);
    } finally {
      setIsLoading(false);
    }
  };

  useServerChanges(["custom-tools"], () => void loadTools());

  useEffect(() => {
    void loadTools();
  }, []);

  const handleToolCreated = (toolId: string) => {
    void loadTools();
    navigate({ to: "/tools/$toolId/edit", params: { toolId } });
  };

  const handleLaunchModal = (toolId: string) => {
    setModalToolId(toolId);
  };

  const handleOpenSidePanel = (toolId: string) => {
    setSideLibraryItem(null);
    setSidePanelToolId((prev) => (prev === toolId ? null : toolId));
  };

  const handleOpenLibrarySidePanel = (item: AvailableToolItem) => {
    setSidePanelToolId(null);
    setSideLibraryItem((prev) => (prev?.id === item.id ? null : item));
  };

  const handleLaunchNewTab = (toolId: string) => {
    window.open(`/tools/${toolId}?standalone=1`, "_blank", "noopener,noreferrer");
  };

  const handleAddToCustomTool = (widgetId: string) => {
    setInitialWidgetId(widgetId);
    setIsCreateOpen(true);
  };

  const filteredTools = useMemo(() => {
    if (!search.trim()) return tools;
    const q = search.toLowerCase();
    return tools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.description && t.description.toLowerCase().includes(q)),
    );
  }, [tools, search]);

  const searchPlaceholder =
    activeTab === "private"
      ? "Filter workspace tools..."
      : activeTab === "marimo"
        ? "Filter Marimo notebooks..."
        : activeTab === "plugins"
          ? "Filter private plugins..."
          : activeTab === "available"
            ? "Filter tool library..."
            : activeTab === "platform"
              ? "Filter platform catalog..."
              : "Filter packages...";

  const hasSideDock = Boolean(sidePanelToolId || sideLibraryItem);

  return (
    <AppLayout activeTeamId={teamId} wide flush>
      <div
        data-testid="tools-gallery-page"
        className="flex-1 flex flex-col h-full bg-background overflow-hidden"
      >
        {/* Crisp Header */}
        <div className="shrink-0 border-b border-border bg-card px-24 py-16">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-12">
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-foreground">Tools</h1>
              <p className="text-xs text-muted-foreground mt-2">
                Build no-AI workspaces, compose widgets, or run Marimo Python apps with RBAC.
              </p>
            </div>

            <div className="flex items-center gap-8">
              <button
                type="button"
                onClick={() => setIsK8sPopupOpen(true)}
                data-testid="open-k8s-flags-popup-btn"
                className="inline-flex items-center gap-6 h-32 px-12 rounded-md border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-xs font-medium text-sky-700 dark:text-sky-300 transition cursor-pointer"
                title="Open Kubernetes ConfigMap Flag Manager Popup"
              >
                <Flag className="size-13" />
                K8s Flag Manager
              </button>

              <input
                type="file"
                ref={fileInputRef}
                onChange={handleImportTool}
                accept=".json"
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                data-testid="import-tool-btn"
                className="inline-flex items-center gap-6 h-32 px-12 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium text-foreground transition cursor-pointer"
              >
                <Upload className="size-13" />
                Import
              </button>

              <button
                type="button"
                onClick={() => {
                  setInitialWidgetId(undefined);
                  setIsCreateOpen(true);
                }}
                data-testid="open-create-tool-modal-btn"
                className="inline-flex items-center gap-6 h-32 px-14 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition cursor-pointer"
              >
                <Plus className="size-13" />
                Create Tool
              </button>
            </div>
          </div>

          {/* Navigation Tabs & Unified Contextual Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-12 mt-16 border-t border-border/60 pt-12">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setActiveTab("private")}
                data-testid="tab-private-tools"
                className={`h-30 px-12 rounded-md text-xs font-medium inline-flex items-center gap-6 transition cursor-pointer ${
                  activeTab === "private"
                    ? "bg-subtle text-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
              >
                <Wrench className="size-12" />
                Workspace Tools
                <span className="text-[11px] font-mono text-muted-foreground">{tools.length}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("marimo")}
                data-testid="tab-marimo-notebooks"
                className={`h-30 px-12 rounded-md text-xs font-medium inline-flex items-center gap-6 transition cursor-pointer ${
                  activeTab === "marimo"
                    ? "bg-subtle text-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
              >
                <FileCode2 className="size-12" />
                Marimo Notebooks
                {marimoCount !== null && (
                  <span className="text-[11px] font-mono text-muted-foreground">{marimoCount}</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("available")}
                data-testid="tab-available-tools"
                className={`h-30 px-12 rounded-md text-xs font-medium inline-flex items-center gap-6 transition cursor-pointer ${
                  activeTab === "available"
                    ? "bg-subtle text-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
              >
                <Sparkles className="size-12" />
                Tool Library
                <span className="text-[11px] font-mono text-muted-foreground">
                  {AVAILABLE_LIBRARY_COUNT}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("platform")}
                data-testid="tab-platform-tools"
                className={`h-30 px-12 rounded-md text-xs font-medium inline-flex items-center gap-6 transition cursor-pointer ${
                  activeTab === "platform"
                    ? "bg-subtle text-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
              >
                <Layers className="size-12" />
                Widget Catalog
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("packages")}
                data-testid="tab-packages"
                className={`h-30 px-12 rounded-md text-xs font-medium inline-flex items-center gap-6 transition cursor-pointer ${
                  activeTab === "packages"
                    ? "bg-subtle text-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
              >
                <Package className="size-12" />
                Packages
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("plugins")}
                data-testid="tab-plugins"
                className={`h-30 px-12 rounded-md text-xs font-medium inline-flex items-center gap-6 transition cursor-pointer ${
                  activeTab === "plugins"
                    ? "bg-subtle text-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
              >
                <Plug className="size-12" />
                Private Plugins
              </button>
            </div>

            <div className="flex items-center gap-8">
              {/* Show Bento / List switcher only on Workspace Tools where it applies */}
              {activeTab === "private" && (
                <>
                  <div className="flex items-center gap-2 border border-border rounded-md p-2 bg-background">
                    <button
                      type="button"
                      onClick={() => setViewMode("bento")}
                      data-testid="toggle-view-bento"
                      className={`p-5 rounded transition cursor-pointer ${
                        viewMode === "bento"
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                      title="Bento Board View"
                    >
                      <LayoutGrid className="size-13" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("directory")}
                      data-testid="toggle-view-directory"
                      className={`p-5 rounded transition cursor-pointer ${
                        viewMode === "directory"
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                      title="Uniform Grid View"
                    >
                      <List className="size-13" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadTools()}
                    title="Refresh tools"
                    className="size-32 rounded-md border border-border bg-background hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition cursor-pointer"
                  >
                    <RefreshCw className={`size-13 ${isLoading ? "animate-spin" : ""}`} />
                  </button>
                </>
              )}

              <div className="relative w-full sm:w-260">
                <Search className="size-14 absolute left-10 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={searchPlaceholder}
                  data-testid="tools-search-input"
                  className="w-full h-32 pl-32 pr-12 text-xs rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Main Content Body (with OpenCode-style Side-by-Side Docked Runner) */}
        {(() => {
          const galleryBody =
            activeTab === "marimo" ? (
              <div className="flex-1 p-16 h-full min-h-0 flex flex-col overflow-hidden">
                <MarimoNotebooksTab searchQuery={search} onCountChange={setMarimoCount} />
              </div>
            ) : (
            <div className="flex-1 p-24 h-full overflow-y-auto">
              {activeTab === "available" ? (
                <AvailableToolsTab
                  searchQuery={search}
                  onSearchChange={setSearch}
                  onAddToCustomTool={handleAddToCustomTool}
                  onOpenSidePanel={handleOpenLibrarySidePanel}
                  onOpenK8sPopup={() => setIsK8sPopupOpen(true)}
                />
              ) : activeTab === "private" ? (
                viewMode === "bento" ? (
                  <BentoToolsTab
                    tools={filteredTools}
                    isLoading={isLoading}
                    onRefresh={loadTools}
                    onCreateOpen={() => {
                      setInitialWidgetId(undefined);
                      setIsCreateOpen(true);
                    }}
                    onLaunchModal={handleLaunchModal}
                    onLaunchNewTab={handleLaunchNewTab}
                    onOpenSidePanel={handleOpenSidePanel}
                    onQuickCreateTimeConverter={handleQuickCreateTimeConverter}
                    onOpenK8sPopup={() => setIsK8sPopupOpen(true)}
                  />
                ) : (
                  <PrivateToolsTab
                    tools={filteredTools}
                    isLoading={isLoading}
                    onRefresh={loadTools}
                    onCreateOpen={() => {
                      setInitialWidgetId(undefined);
                      setIsCreateOpen(true);
                    }}
                    onOpenSidePanel={handleOpenSidePanel}
                  />
                )
              ) : activeTab === "plugins" ? (
                <PluginsTab searchQuery={search} />
              ) : activeTab === "packages" ? (
                <PackagesTab searchQuery={search} onInstalled={handleToolCreated} />
              ) : (
                <PlatformToolsTab searchQuery={search} onAddToCustomTool={handleAddToCustomTool} />
              )}
            </div>
          );

          if (!hasSideDock) {
            return <div className="flex-1 min-h-0 flex flex-col">{galleryBody}</div>;
          }

          return (
            <ResizablePanelGroup orientation="horizontal" className="flex-1 min-h-0">
              <ResizablePanel defaultSize={55} minSize="35%">
                {galleryBody}
              </ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel defaultSize={45} minSize="28%" maxSize="65%">
                {sidePanelToolId ? (
                  <ToolSidePanel
                    toolId={sidePanelToolId}
                    onClose={() => setSidePanelToolId(null)}
                    onOpenModal={(id) => {
                      setSidePanelToolId(null);
                      handleLaunchModal(id);
                    }}
                  />
                ) : sideLibraryItem ? (
                  <aside
                    data-testid="library-side-panel"
                    className="flex flex-col h-full min-h-0 bg-canvas border-l border-border overflow-hidden"
                  >
                    <div className="h-48 shrink-0 border-b border-border bg-card px-16 flex items-center justify-between gap-8">
                      <div className="flex items-center gap-8 min-w-0">
                        <div className="size-28 rounded-md bg-subtle border border-line text-foreground flex items-center justify-center shrink-0">
                          <sideLibraryItem.icon className="size-14" />
                        </div>
                        <span className="text-xs font-semibold text-foreground truncate">
                          {sideLibraryItem.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-6 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleAddToCustomTool(sideLibraryItem.widgetId)}
                          className="inline-flex items-center gap-4 h-28 px-10 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition cursor-pointer"
                        >
                          <Plus className="size-12" />
                          Create Tool
                        </button>
                        <button
                          type="button"
                          onClick={() => setSideLibraryItem(null)}
                          className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition cursor-pointer"
                        >
                          <X className="size-14" />
                        </button>
                      </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-16">
                      {sideLibraryItem.renderPreview("expanded")}
                    </div>
                  </aside>
                ) : null}
              </ResizablePanel>
            </ResizablePanelGroup>
          );
        })()}

        <PackageConsentModal
          capabilities={pendingImport ? capabilitiesFromManifest(pendingImport) : null}
          busy={importBusy}
          onConfirm={() => void confirmImport()}
          onCancel={() => setPendingImport(null)}
        />

        <ToolModalRunner toolId={modalToolId} onClose={() => setModalToolId(null)} />

        <K8sFlagsPopupModal open={isK8sPopupOpen} onClose={() => setIsK8sPopupOpen(false)} />

        <CreateToolModal
          isOpen={isCreateOpen}
          onClose={() => setIsCreateOpen(false)}
          onCreated={handleToolCreated}
          initialWidgetId={initialWidgetId}
        />
      </div>
    </AppLayout>
  );
}

export default ToolsPage;
