import {
  Activity,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Clock,
  Code,
  Columns,
  Database,
  FileCode2,
  Flag,
  Layers,
  Layout,
  Lock,
  Send,
  Table,
  Terminal,
  Users,
  Wrench,
  X,
  Zap,
} from "lucide-react";

import type React from "react";
import { useEffect, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { type NotebookSummary, notebooksApi } from "@/features/notebooks/api";
import {
  type BackendScriptConfig,
  type CreateCustomToolRequest,
  createCustomTool,
  type DefaultLaunchMode,
} from "../api";
import type { ContainerInstanceNode, LayoutNode, VariableDefinition } from "../ast";
import { StyledSelect } from "./tool-card-shared";

export interface CreateToolModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (toolId: string) => void;
  initialWidgetId?: string;
}

const AVAILABLE_ICONS = [
  { name: "wrench", icon: Wrench, label: "Wrench" },
  { name: "clock", icon: Clock, label: "Clock" },
  { name: "layout", icon: Layout, label: "Layout" },
  { name: "database", icon: Database, label: "Database" },
  { name: "send", icon: Send, label: "API Send" },
  { name: "activity", icon: Activity, label: "Activity" },
  { name: "zap", icon: Zap, label: "Automation" },
  { name: "columns", icon: Columns, label: "Split" },
  { name: "layers", icon: Layers, label: "Tabs" },
  { name: "file-code", icon: FileCode2, label: "Marimo" },
  { name: "code", icon: Code, label: "HTML" },
  { name: "table", icon: Table, label: "Table" },
  { name: "flag", icon: Flag, label: "K8s Flags" },
];

interface StarterTemplate {
  id: string;
  name: string;
  badge: string;
  description: string;
  defaultIcon: string;
  defaultLaunchMode?: DefaultLaunchMode;
  gridColSpan?: number;
  gridRowSpan?: number;
  getLayout: (widgetId?: string, marimoNotebookId?: string) => ContainerInstanceNode;
  variables?: Record<string, VariableDefinition>;
  backendScript?: BackendScriptConfig;
}

const TEMPLATES: StarterTemplate[] = [
  {
    id: "action-table",
    name: "Action + Table Console",
    badge: "No-AI App",
    description: "Filter inputs, Python backend action, searchable Data Table & JSON inspector",
    defaultIcon: "table",
    defaultLaunchMode: "modal",
    gridColSpan: 3,
    gridRowSpan: 2,
    getLayout: () => ({
      id: "root_stack",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical", gap: 16 },
      children: [
        {
          id: "w_filters",
          type: "widget",
          widgetId: "core.ui.filter-bar",
          title: "Parameters",
          config: {
            columns: 3,
            liveSync: true,
            showSubmit: false,
            fields: [
              { key: "filter", label: "Search Filter", type: "text", placeholder: "e.g. prod" },
              { key: "limit", label: "Limit", type: "number", defaultValue: 25 },
            ],
          },
        },
        {
          id: "w_run_btn",
          type: "widget",
          widgetId: "core.connector.action-button",
          title: "Fetch Items",
          config: { action: "list_items", label: "Load Items", showResult: false, autoRun: true },
          inputBindings: {
            "parameters.filter": "$state.filter",
            "parameters.limit": "$state.limit",
          },
          outputBindings: { onResult: "$state.itemsResult" },
        },
        {
          id: "w_table",
          type: "widget",
          widgetId: "core.connector.data-table",
          title: "Results",
          config: { path: "items", columns: [] },
          inputBindings: { rows: "$state.itemsResult" },
          outputBindings: { onSelectRow: "$state.selectedItem" },
        },
        {
          id: "w_detail",
          type: "widget",
          widgetId: "core.ui.json-viewer",
          title: "Selected Row Detail",
          config: { defaultExpandedDepth: 2 },
          inputBindings: { data: "$state.selectedItem" },
        },
      ] as LayoutNode[],
    }),
    backendScript: {
      runtime: "python",
      executionTarget: "server_sandboxed",
      timeoutSeconds: 15,
      scopes: [],
      actions: [
        {
          name: "list_items",
          title: "List items",
          description: "Return filtered sample items or live platform data.",
          inputSchema: {
            type: "object",
            properties: {
              filter: { type: "string" },
              limit: { type: "integer", default: 25 },
            },
          },
          readOnly: true,
          destructive: false,
          mcp: false,
        },
      ],
      code: `async def list_items(ctx):
    me = await tools.whoami()
    q = str(ctx.inputs.get("filter") or "").lower()
    limit = int(ctx.inputs.get("limit") or 25)
    sample = [
        {"id": 1, "name": "api-gateway", "env": "prod", "status": "healthy", "owner": me["user"]["email"]},
        {"id": 2, "name": "worker-queue", "env": "staging", "status": "degraded", "owner": me["user"]["email"]},
        {"id": 3, "name": "billing-cron", "env": "prod", "status": "healthy", "owner": me["user"]["email"]},
    ]
    if q:
        sample = [row for row in sample if q in row["name"].lower() or q in row["env"].lower()]
    return {"items": sample[:limit], "total": len(sample)}
`,
    },
  },
  {
    id: "marimo-app",
    name: "Marimo Python App",
    badge: "Marimo",
    description: "Interactive reactive Python notebook running in clean App Mode (code hidden)",
    defaultIcon: "file-code",
    defaultLaunchMode: "modal",
    gridColSpan: 3,
    gridRowSpan: 3,
    getLayout: (_wId, marimoNotebookId) => ({
      id: "root_stack",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical", gap: 16 },
      children: [
        {
          id: "w_marimo",
          type: "widget",
          widgetId: "core.marimo-app",
          title: "Marimo Reactive App",
          config: {
            notebookId: marimoNotebookId || "",
            renderMode: "native",
            mode: "run",
            height: 640,
            passParams: true,
          },
        },
      ],
    }),
  },
  {
    id: "html-python",
    name: "Custom HTML + Python UI",
    badge: "Custom UI",
    description: "Design any custom interface using Harsha CSS tokens + Python backend actions",
    defaultIcon: "code",
    defaultLaunchMode: "modal",
    gridColSpan: 3,
    gridRowSpan: 2,
    getLayout: () => ({
      id: "root_stack",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical", gap: 16 },
      children: [
        {
          id: "w_custom_html",
          type: "widget",
          widgetId: "core.connector.html-sandbox",
          title: "Custom Interactive UI",
          config: {
            height: 360,
            html: `<div class="stack">
  <div class="card row" style="justify-content: space-between;">
    <div>
      <div class="kpi-label">Interactive Tool</div>
      <div class="kpi-value" id="headline">Ready</div>
    </div>
    <button id="go" class="btn btn-primary">Run Python Action</button>
  </div>
  <div class="card">
    <div class="row" style="margin-bottom: 8px;">
      <input id="queryInput" class="input" placeholder="Optional parameter..." style="flex: 1;" />
      <span class="badge badge-ok" id="badge">Connected</span>
    </div>
    <pre id="out">Click Run Python Action to inspect output...</pre>
  </div>
</div>
<script>
document.getElementById("go").onclick = async () => {
  const q = document.getElementById("queryInput").value;
  document.getElementById("headline").textContent = "Running...";
  try {
    const res = await tester.run("run", { query: q });
    document.getElementById("headline").textContent = "Done";
    document.getElementById("out").textContent = JSON.stringify(res.result, null, 2);
  } catch (err) {
    document.getElementById("headline").textContent = "Error";
    document.getElementById("out").textContent = err.message || String(err);
  }
};
</script>`,
          },
        },
      ],
    }),
    backendScript: {
      runtime: "python",
      executionTarget: "server_sandboxed",
      timeoutSeconds: 15,
      scopes: [],
      actions: [
        {
          name: "run",
          title: "Run",
          description: "Execute custom tool action and return JSON payload.",
          inputSchema: {
            type: "object",
            properties: { query: { type: "string" } },
          },
          readOnly: true,
          destructive: false,
          mcp: false,
        },
      ],
      code: `async def run(ctx):
    me = await tools.whoami()
    return {
        "user": me["user"]["email"],
        "query": ctx.inputs.get("query", ""),
        "status": "ok",
    }
`,
    },
  },
  {
    id: "stack",
    name: "Vertical Stack",
    badge: "Layout",
    description: "Blocks stacked vertically in flexible layout",
    defaultIcon: "wrench",
    getLayout: (wId) => ({
      id: "root_stack",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical", gap: 16 },
      children: wId
        ? [
            {
              id: "w_initial",
              type: "widget",
              widgetId: wId,
              title: "Primary Widget",
              config: {},
            },
          ]
        : [],
    }),
  },
  {
    id: "split",
    name: "Side-by-Side Split",
    badge: "Layout",
    description: "Two-pane resizable master-detail layout",
    defaultIcon: "columns",
    getLayout: (wId) => ({
      id: "root_split",
      type: "container",
      containerType: "split",
      props: { ratio: [35, 65] },
      children: [
        {
          id: "w_left",
          type: "widget",
          widgetId: wId || "core.sql-runner",
          title: "Navigation / Query",
          config: {},
        },
        {
          id: "w_right",
          type: "widget",
          widgetId: "core.http-requester",
          title: "Detail / Requester",
          config: {},
        },
      ],
    }),
  },
  {
    id: "grid",
    name: "Dashboard Grid",
    badge: "Layout",
    description: "Two-column grid layout for metrics and tables",
    defaultIcon: "layout",
    getLayout: () => ({
      id: "root_grid",
      type: "container",
      containerType: "grid",
      props: { columns: 2, gap: 16 },
      children: [
        {
          id: "w_metric1",
          type: "widget",
          widgetId: "core.metric-sparkline",
          title: "CPU Utilization",
          config: { metricKey: "cpu" },
        },
        {
          id: "w_metric2",
          type: "widget",
          widgetId: "core.metric-sparkline",
          title: "Memory Usage",
          config: { metricKey: "memory" },
        },
      ],
    }),
  },
  {
    id: "time-converter",
    name: "Timezone Converter",
    badge: "Starter",
    description: "Live multi-timezone conversion with world hubs and relative diffs",
    defaultIcon: "clock",
    gridColSpan: 3,
    gridRowSpan: 2,
    getLayout: () => ({
      id: "root_stack",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical", gap: 16 },
      children: [
        {
          id: "w_time_conv",
          type: "widget",
          widgetId: "core.time-converter",
          title: "Timezone Converter",
          config: {
            defaultSourceZone: "UTC",
            defaultTargetZone: "Asia/Kolkata",
            default24Hour: false,
            showWorldClock: true,
          },
        },
      ],
    }),
    variables: {
      source_timezone: {
        type: "string",
        defaultValue: "UTC",
        description: "Source timezone identifier",
      },
      target_timezone: {
        type: "string",
        defaultValue: "Asia/Kolkata",
        description: "Target timezone identifier",
      },
    },
    backendScript: {
      runtime: "python",
      code: 'from datetime import datetime\nfrom zoneinfo import ZoneInfo\n\nasync def run(ctx):\n    src = ctx.inputs.get("source_timezone", "UTC")\n    tgt = ctx.inputs.get("target_timezone", "Asia/Kolkata")\n    now = datetime.now(ZoneInfo(src))\n    converted = now.astimezone(ZoneInfo(tgt))\n    return {\n        "source_tz": src,\n        "target_tz": tgt,\n        "formatted": converted.strftime("%Y-%m-%d %H:%M:%S %Z"),\n        "epoch": int(converted.timestamp())\n    }\n',
      timeoutSeconds: 10,
    },
  },
  {
    id: "k8s-configmap-flags",
    name: "K8s ConfigMap Flags",
    badge: "Popup Tool",
    description:
      "Tunnel-routed Kubernetes ConfigMap flag selector, visual YAML path picker & auto pod restart monitor",
    defaultIcon: "flag",
    defaultLaunchMode: "modal",
    gridColSpan: 3,
    gridRowSpan: 2,
    getLayout: () => ({
      id: "root_stack",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical", gap: 16 },
      children: [
        {
          id: "w_k8s_flags",
          type: "widget",
          widgetId: "core.k8s-configmap-flags",
          title: "Kubernetes ConfigMap Flag Manager",
          config: {
            namespace: "default",
            apiMode: "auto",
            tlsVerify: true,
          },
        },
      ],
    }),
  },
];

export function CreateToolModal({
  isOpen,
  onClose,
  onCreated,
  initialWidgetId,
}: CreateToolModalProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [icon, setIcon] = useState("wrench");
  const [visibility, setVisibility] = useState<"private" | "team" | "public">("private");
  const [selectedTemplate, setSelectedTemplate] = useState(
    initialWidgetId ? "stack" : "action-table",
  );
  const [launchMode, setLaunchMode] = useState<DefaultLaunchMode>("glance");
  const [marimoMode, setMarimoMode] = useState<"create" | "existing">("create");
  const [existingNotebookId, setExistingNotebookId] = useState("");
  const [notebooks, setNotebooks] = useState<NotebookSummary[]>([]);
  const [showCustomize, setShowCustomize] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return;
    if (initialWidgetId) {
      setSelectedTemplate("stack");
    }
    void notebooksApi
      .list()
      .then((items) => {
        setNotebooks(items);
        if (items.length > 0 && !existingNotebookId) {
          setExistingNotebookId(items[0]!.id);
        }
      })
      .catch(() => setNotebooks([]));
  }, [isOpen, initialWidgetId]);

  if (!isOpen) return null;

  const activeTemplate = TEMPLATES.find((t) => t.id === selectedTemplate) || TEMPLATES[0]!;
  const previewLayout = activeTemplate.getLayout(initialWidgetId, existingNotebookId);

  const handleSelectTemplate = (tmpl: StarterTemplate) => {
    setSelectedTemplate(tmpl.id);
    if (tmpl.defaultIcon) setIcon(tmpl.defaultIcon);
    if (tmpl.defaultLaunchMode) setLaunchMode(tmpl.defaultLaunchMode);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Tool name is required");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const template = activeTemplate;
      let marimoNotebookId = existingNotebookId;

      if (template.id === "marimo-app") {
        if (marimoMode === "create") {
          const nb = await notebooksApi.create({
            title: name.trim(),
            description: description.trim() || "Created from Tools Gallery Creator",
            template: "tool_app",
            visibility: visibility === "team" ? "team" : "private",
            teamAccess: visibility === "team" ? "run" : "none",
            defaultMode: "run",
            tags: ["tool-app"],
          });
          marimoNotebookId = nb.id;
        } else if (!marimoNotebookId) {
          setError("Select an existing Marimo notebook or choose Create New.");
          setIsSubmitting(false);
          return;
        }
      }

      const layout = template.getLayout(initialWidgetId, marimoNotebookId);

      const payload: CreateCustomToolRequest = {
        name: name.trim(),
        description: description.trim() || undefined,
        icon: icon || template.defaultIcon || "wrench",
        visibility,
        layout,
        variables: template.variables ?? {},
        backendScript: template.backendScript,
        gridColSpan: template.gridColSpan ?? 2,
        gridRowSpan: template.gridRowSpan ?? 2,
        defaultLaunchMode: launchMode,
      };

      const result = await createCustomTool(payload);
      toast.success(`Created "${result.name}"`);
      onCreated(result.id);
      onClose();
    } catch (err: any) {
      const errMsg = err?.message || "Failed to create custom tool";
      setError(errMsg);
      toast.error(errMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const launchOptions = [
    { value: "glance", label: "Fullscreen Page" },
    { value: "modal", label: "Popup Modal" },
    { value: "new_tab", label: "New Browser Tab" },
  ];

  const notebookOptions =
    notebooks.length === 0
      ? [{ value: "", label: "No existing notebooks found" }]
      : notebooks.map((nb) => ({ value: nb.id, label: `${nb.title} (${nb.visibility})` }));

  return (
    <div
      data-testid="create-tool-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-16 animate-in fade-in duration-150"
    >
      <div className="relative w-full max-w-4xl rounded-xl border border-border bg-card text-card-foreground shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Unified h-48 Modal Header */}
        <div className="h-48 shrink-0 flex items-center justify-between border-b border-border px-20 bg-card">
          <div className="flex items-center gap-8">
            <h2 className="text-sm font-semibold text-foreground">Create Custom Tool</h2>
            <span className="text-xs text-muted-foreground hidden sm:inline">
              No-AI visual builder, Python actions &amp; Marimo apps
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="size-28 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground flex items-center justify-center transition cursor-pointer"
          >
            <X className="size-15" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-y-auto">
            {/* Left Configuration Column */}
            <div className="lg:col-span-7 p-20 flex flex-col gap-16 border-b lg:border-b-0 lg:border-r border-border">
              {error && (
                <div className="text-xs text-destructive p-10 rounded-md bg-destructive/10 border border-destructive/20 font-medium">
                  {error}
                </div>
              )}

              {/* Tool Name */}
              <div className="flex flex-col gap-6">
                <label className="text-xs font-medium text-foreground">Tool Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Release Health Monitor"
                  required
                  className="h-36 px-12 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>

              {/* Starting Template */}
              <div className="flex flex-col gap-8">
                <label className="text-xs font-medium text-foreground">Starting Blueprint</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
                  {TEMPLATES.map((tmpl) => {
                    const active = selectedTemplate === tmpl.id;
                    return (
                      <button
                        key={tmpl.id}
                        type="button"
                        onClick={() => handleSelectTemplate(tmpl)}
                        data-testid={`template-${tmpl.id}`}
                        className={`p-10 rounded-lg border text-left flex flex-col gap-4 transition cursor-pointer ${
                          active
                            ? "border-accent-primary bg-accent-soft/50 ring-1 ring-accent-primary/40"
                            : "border-border bg-background hover:bg-muted/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-6">
                          <span className="text-xs font-semibold text-foreground truncate">
                            {tmpl.name}
                          </span>
                          <span className="text-[11px] font-mono px-6 py-1 rounded bg-subtle text-muted-foreground shrink-0">
                            {tmpl.badge}
                          </span>
                        </div>
                        <span className="text-[11px] text-muted-foreground leading-snug line-clamp-2">
                          {tmpl.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Marimo Notebook Source */}
              {selectedTemplate === "marimo-app" && (
                <div
                  data-testid="create-marimo-options"
                  className="flex flex-col gap-10 p-12 rounded-lg border border-border bg-canvas"
                >
                  <div className="flex items-center justify-between gap-8">
                    <span className="text-xs font-semibold text-foreground flex items-center gap-6">
                      <FileCode2 className="size-14 text-accent-primary" />
                      Marimo Notebook Source
                    </span>
                    <div className="flex items-center gap-2 p-2 rounded-md border border-border bg-background">
                      <button
                        type="button"
                        onClick={() => setMarimoMode("create")}
                        className={`px-8 py-3 rounded text-xs font-medium transition cursor-pointer ${
                          marimoMode === "create"
                            ? "bg-muted text-foreground font-semibold"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Create New
                      </button>
                      <button
                        type="button"
                        onClick={() => setMarimoMode("existing")}
                        className={`px-8 py-3 rounded text-xs font-medium transition cursor-pointer ${
                          marimoMode === "existing"
                            ? "bg-muted text-foreground font-semibold"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Link Existing
                      </button>
                    </div>
                  </div>

                  {marimoMode === "create" ? (
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Generates a reactive <code className="font-mono">.py</code> app with{" "}
                      <code className="font-mono">mo.ui.form</code> and Harsha SDK access, rendered
                      natively without iframes.
                    </p>
                  ) : (
                    <StyledSelect
                      value={existingNotebookId}
                      onValueChange={setExistingNotebookId}
                      options={notebookOptions}
                      placeholder="Select notebook..."
                      className="h-32 text-xs"
                    />
                  )}
                </div>
              )}

              {/* Access Visibility */}
              <div className="flex flex-col gap-8">
                <label className="text-xs font-medium text-foreground">Access</label>
                <div className="grid grid-cols-2 gap-8">
                  <button
                    type="button"
                    onClick={() => setVisibility("private")}
                    className={`p-10 rounded-lg border text-left flex flex-col gap-4 transition cursor-pointer ${
                      visibility === "private"
                        ? "border-accent-primary bg-accent-soft/50 ring-1 ring-accent-primary/40"
                        : "border-border bg-background hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-center gap-6 font-medium text-xs text-foreground">
                      <Lock className="size-13 text-muted-foreground" />
                      <span>Private</span>
                    </div>
                    <span className="text-[11px] leading-snug text-muted-foreground">
                      Only you can open, edit, or run this tool.
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setVisibility("team")}
                    className={`p-10 rounded-lg border text-left flex flex-col gap-4 transition cursor-pointer ${
                      visibility === "team"
                        ? "border-accent-primary bg-accent-soft/50 ring-1 ring-accent-primary/40"
                        : "border-border bg-background hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-center gap-6 font-medium text-xs text-foreground">
                      <Users className="size-13 text-accent-primary" />
                      <span>Team Workspace</span>
                    </div>
                    <span className="text-[11px] leading-snug text-muted-foreground">
                      Shared with members of your active team.
                    </span>
                  </button>
                </div>
              </div>

              {/* Progressive Disclosure for Secondary Settings */}
              <div className="border-t border-border/60 pt-12">
                <button
                  type="button"
                  onClick={() => setShowCustomize((v) => !v)}
                  className="flex items-center gap-6 text-xs font-medium text-muted-foreground hover:text-foreground transition cursor-pointer"
                >
                  {showCustomize ? (
                    <ChevronDown className="size-14" />
                  ) : (
                    <ChevronRight className="size-14" />
                  )}
                  Customize icon, description &amp; default launch mode
                </button>

                {showCustomize && (
                  <div className="mt-12 flex flex-col gap-12 pl-4">
                    <div className="flex flex-col gap-6">
                      <label className="text-xs font-medium text-foreground">
                        Description (optional)
                      </label>
                      <textarea
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        rows={2}
                        placeholder="What does this tool do?"
                        className="w-full p-10 rounded-md border border-input bg-background text-xs resize-none focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-12">
                      <div className="flex flex-col gap-6">
                        <label className="text-xs font-medium text-foreground">Launch Mode</label>
                        <StyledSelect
                          value={launchMode}
                          onValueChange={(v) => setLaunchMode(v as DefaultLaunchMode)}
                          options={launchOptions}
                          className="h-34 text-xs"
                        />
                      </div>

                      <div className="flex flex-col gap-6">
                        <label className="text-xs font-medium text-foreground">Icon</label>
                        <div className="flex flex-wrap gap-6">
                          {AVAILABLE_ICONS.map((item) => {
                            const IconComponent = item.icon;
                            const isSelected = icon === item.name;
                            return (
                              <button
                                key={item.name}
                                type="button"
                                onClick={() => setIcon(item.name)}
                                title={item.label}
                                className={`size-30 rounded-md border flex items-center justify-center transition cursor-pointer ${
                                  isSelected
                                    ? "border-accent-primary bg-accent-soft text-accent-primary"
                                    : "border-border bg-background hover:bg-muted text-muted-foreground"
                                }`}
                              >
                                <IconComponent className="size-14" />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Live Blueprint Preview */}
            <div className="hidden lg:flex lg:col-span-5 flex-col justify-between p-20 bg-canvas">
              <div className="flex flex-col gap-14">
                <div>
                  <span className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                    Blueprint Preview
                  </span>
                  <h3 className="text-sm font-semibold text-foreground mt-4">
                    {activeTemplate.name}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-4 leading-relaxed">
                    {activeTemplate.description}
                  </p>
                </div>

                {/* Structural AST Preview */}
                <div className="rounded-lg border border-border bg-card p-14 flex flex-col gap-8">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="font-mono uppercase">{previewLayout.containerType} root</span>
                    <span className="font-mono">
                      {activeTemplate.gridColSpan ?? 2}x{activeTemplate.gridRowSpan ?? 2} tile
                    </span>
                  </div>

                  <div className="flex flex-col gap-6">
                    {previewLayout.children.length === 0 ? (
                      <div className="p-12 rounded-md border border-dashed border-border text-center text-xs text-muted-foreground">
                        Empty container — add widgets in Canvas Builder
                      </div>
                    ) : (
                      previewLayout.children.map((child) => (
                        <div
                          key={child.id}
                          className="p-10 rounded-md border border-border bg-canvas flex items-center justify-between gap-8"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-foreground truncate">
                              {child.title || child.id}
                            </div>
                            <div className="text-[11px] font-mono text-muted-foreground truncate">
                              {child.type === "widget" ? child.widgetId : child.containerType}
                            </div>
                          </div>
                          <ArrowRight className="size-12 text-muted-foreground shrink-0" />
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {activeTemplate.backendScript && (
                  <div className="rounded-lg border border-border bg-card p-12 flex items-center justify-between gap-8">
                    <div className="flex items-center gap-8">
                      <Terminal className="size-14 text-accent-primary shrink-0" />
                      <div>
                        <div className="text-xs font-medium text-foreground">
                          Python Action Backend
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Sandboxed server execution with typed inputs
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {selectedTemplate === "marimo-app" && (
                  <div className="rounded-lg border border-border bg-card p-12 flex items-center gap-8">
                    <FileCode2 className="size-14 text-accent-primary shrink-0" />
                    <div>
                      <div className="text-xs font-medium text-foreground">
                        Native UI + Marimo Runtime
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Zero-iframe controls with optional full Marimo toggle
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="text-[11px] text-muted-foreground border-t border-border pt-12">
                Opens directly in the Visual Canvas Builder after creation.
              </div>
            </div>
          </div>

          {/* Crisp Modal Footer */}
          <div className="shrink-0 flex items-center justify-end gap-8 px-20 py-12 border-t border-border bg-card">
            <button
              type="button"
              onClick={onClose}
              className="h-32 px-14 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium text-foreground transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !name.trim()}
              data-testid="confirm-create-tool"
              className="h-32 px-16 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition cursor-pointer"
            >
              {isSubmitting ? "Creating..." : "Create Tool"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default CreateToolModal;
