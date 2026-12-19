import React from "react";
import type { WidgetInstanceNode } from "./ast";
import {
  DEFAULT_WIDGET_REGISTRY,
  registerWidgetManifest,
  useWidgetRegistry,
  type WidgetManifest,
  type WidgetRegistry,
} from "./engine/widget-outlet";
import {
  ActionButtonWidget,
  DataTableWidget,
  HtmlSandboxWidget,
  StreamViewWidget,
} from "./widgets/connectors";
import { HttpRequesterWidget } from "./widgets/http-requester";
import { K8sConfigMapFlagsWidget } from "./widgets/k8s-configmap-flags";
import { LoadtestStudioWidget } from "./widgets/loadtest-studio";
import { MarimoAppWidget } from "./widgets/marimo-app";
import { MetricSparklineWidget } from "./widgets/metric-sparkline";
import { ModelSelectorWidget } from "./widgets/model-selector";
import { PlatformEmbedWidget } from "./widgets/platform-embed";
import { SqlRunnerWidget } from "./widgets/sql-runner";
import { TimeConverterWidget } from "./widgets/time-converter";
import { TunnelNetworkWidget } from "./widgets/tunnel-network";
import { TunnelTerminalWidget } from "./widgets/tunnel-terminal";
import {
  UiFilterBarWidget,
  UiJsonViewerWidget,
  UiMarkdownWidget,
  UiStatCardWidget,
} from "./widgets/ui-primitives";

export {
  DEFAULT_WIDGET_REGISTRY,
  registerWidgetManifest,
  useWidgetRegistry,
  type WidgetManifest,
  type WidgetRegistry,
};

export interface WidgetCatalogItem {
  widgetId: string;
  name: string;
  title: string;
  category: "database" | "api" | "monitoring" | "utility" | "connector" | "ui" | "notebook";
  description: string;
  icon: string;
  defaultConfig: Record<string, any>;
  inputPorts: Array<{ name: string; type: string; label: string }>;
  outputPorts: Array<{ name: string; type: string; label: string }>;
}

export const BUILTIN_WIDGET_CATALOG: WidgetCatalogItem[] = [
  {
    widgetId: "core.sql-runner",
    name: "SQL Query Runner",
    title: "SQL Query Runner",
    category: "database",
    description:
      "Execute SQL queries against database connections with auto-run and tabular output.",
    icon: "database",
    defaultConfig: {
      query: "SELECT * FROM users LIMIT 10;",
    },
    inputPorts: [
      { name: "query", type: "string", label: "Query Text" },
      { name: "connectionId", type: "string", label: "Database Connection ID" },
    ],
    outputPorts: [
      { name: "onSelectRow", type: "object", label: "Selected Table Row" },
      { name: "onResult", type: "object", label: "Execution Result Set" },
    ],
  },
  {
    widgetId: "core.http-requester",
    name: "HTTP Requester",
    title: "HTTP Requester",
    category: "api",
    description:
      "Send parameterized REST API requests with method, headers, payload, and response viewer.",
    icon: "send",
    defaultConfig: {
      method: "GET",
      url: "https://api.test/health",
    },
    inputPorts: [
      { name: "url", type: "string", label: "Target URL" },
      { name: "method", type: "string", label: "HTTP Method" },
      { name: "headers", type: "object", label: "Request Headers" },
      { name: "body", type: "object", label: "Request Body" },
    ],
    outputPorts: [{ name: "onResponse", type: "object", label: "HTTP Response Payload" }],
  },
  {
    widgetId: "core.metric-sparkline",
    name: "System Metric Sparkline",
    title: "System Metric Sparkline",
    category: "monitoring",
    description: "Real-time system resource sparkline visualizing CPU, Memory, or request rates.",
    icon: "activity",
    defaultConfig: {
      metricKey: "cpu",
      timeWindow: "5m",
    },
    inputPorts: [
      { name: "metricKey", type: "string", label: "Metric Key (cpu/memory/latency)" },
      { name: "timeWindow", type: "string", label: "Time Window" },
    ],
    outputPorts: [],
  },
  {
    widgetId: "core.time-converter",
    name: "Timezone Converter",
    title: "Timezone Converter",
    category: "utility",
    description:
      "Multi-timezone converter with DST calculation, relative day shifts, and multi-format copy.",
    icon: "clock",
    defaultConfig: {
      defaultSourceZone: "UTC",
      defaultTargetZone: "Asia/Kolkata",
      default24Hour: false,
      showWorldClock: true,
    },
    inputPorts: [
      { name: "sourceZone", type: "string", label: "Source Timezone" },
      { name: "targetZone", type: "string", label: "Target Timezone" },
      { name: "baseIsoTime", type: "string", label: "Base Timestamp (ISO)" },
      { name: "is24Hour", type: "boolean", label: "24-Hour Format" },
    ],
    outputPorts: [
      { name: "onConverted", type: "object", label: "Converted Time Object" },
      { name: "targetTime", type: "string", label: "Formatted Target Time" },
      { name: "offsetString", type: "string", label: "Target Offset (UTC+X)" },
      { name: "epochSeconds", type: "number", label: "Epoch Seconds" },
    ],
  },
  {
    widgetId: "core.loadtest-studio",
    name: "Distributed Load Tester",
    title: "Distributed Load Tester",
    category: "monitoring",
    description:
      "High-concurrency synthetic load generator with real-time RPS, latency percentiles, and multi-node worker clusters.",
    icon: "zap",
    defaultConfig: {
      targetUrl: "https://api.internal/v1/checkout",
      targetVUs: 100,
      durationSec: 60,
    },
    inputPorts: [
      { name: "targetUrl", type: "string", label: "Target URL" },
      { name: "targetVUs", type: "number", label: "Virtual Users" },
      { name: "durationSec", type: "number", label: "Duration Seconds" },
    ],
    outputPorts: [
      { name: "onComplete", type: "object", label: "Test Run Summary" },
      { name: "currentRps", type: "number", label: "Live Throughput RPS" },
    ],
  },
  {
    widgetId: "core.tunnel-network",
    name: "Tunnel & Remote Networking",
    title: "Tunnel & Remote Networking",
    category: "api",
    description:
      "Encrypted multi-hop micro-tunnel router across private VPCs, Kubernetes clusters, and hybrid edge relays.",
    icon: "network",
    defaultConfig: {
      tunnelName: "PostgreSQL Production",
      localPort: 5433,
      targetHost: "db.internal.cluster:5432",
    },
    inputPorts: [
      { name: "tunnelName", type: "string", label: "Tunnel Name" },
      { name: "localPort", type: "number", label: "Local Forward Port" },
    ],
    outputPorts: [
      { name: "isConnected", type: "boolean", label: "Tunnel Status" },
      { name: "localEndpoint", type: "string", label: "Local Binding URL" },
    ],
  },
  {
    widgetId: "core.model-selector",
    name: "Model & Effort Selector",
    title: "Model & Effort Selector",
    category: "utility",
    description:
      "Adaptive LLM model selector with provider grouping, reasoning effort controls, and interactive chat input group.",
    icon: "sparkles",
    defaultConfig: {
      defaultModel: "gpt-5",
      defaultEffort: "medium",
    },
    inputPorts: [
      { name: "model", type: "string", label: "Model Identifier" },
      { name: "effort", type: "string", label: "Reasoning Effort" },
    ],
    outputPorts: [
      { name: "onSelectModel", type: "string", label: "Selected Model" },
      { name: "onPromptDispatched", type: "object", label: "Dispatched Payload" },
    ],
  },
  {
    widgetId: "core.connector.action-button",
    name: "Action Button",
    title: "Action Button",
    category: "connector",
    description:
      "Runs one of this tool's backend actions, with a form generated from the action's input schema.",
    icon: "play",
    defaultConfig: { action: "run", label: "Run", parameters: {}, showResult: true },
    inputPorts: [{ name: "parameters", type: "object", label: "Extra Parameters" }],
    outputPorts: [
      { name: "onResult", type: "object", label: "Action Result" },
      { name: "onError", type: "string", label: "Error Message" },
      { name: "onLogs", type: "object", label: "Script Logs" },
    ],
  },
  {
    widgetId: "core.connector.data-table",
    name: "Data Table",
    title: "Data Table",
    category: "connector",
    description: "Filterable table of an array of objects, e.g. an action result.",
    icon: "table",
    defaultConfig: { path: "", columns: [] },
    inputPorts: [{ name: "rows", type: "object", label: "Rows (array or object with an array)" }],
    outputPorts: [{ name: "onSelectRow", type: "object", label: "Selected Row" }],
  },
  {
    widgetId: "core.connector.stream-view",
    name: "Stream View",
    title: "Stream View",
    category: "connector",
    description: "Log-style text view. Shows bound text, or polls an action on an interval.",
    icon: "scroll-text",
    defaultConfig: { action: "", intervalSeconds: 5, maxLines: 2000, autoStart: false },
    inputPorts: [
      { name: "text", type: "string", label: "Text or Lines" },
      { name: "parameters", type: "object", label: "Action Parameters" },
    ],
    outputPorts: [{ name: "onResult", type: "object", label: "Latest Action Result" }],
  },
  {
    widgetId: "core.connector.html-sandbox",
    name: "Custom HTML UI",
    title: "Custom HTML UI",
    category: "connector",
    description:
      "Your own HTML and JavaScript in an isolated frame. Call actions with tester.run(action, params).",
    icon: "code",
    defaultConfig: {
      height: 320,
      html: '<button id="go">Run</button><pre id="out"></pre>\n<script>\ndocument.getElementById("go").onclick = async () => {\n  const res = await tester.run("run", {});\n  document.getElementById("out").textContent = JSON.stringify(res.result, null, 2);\n};\n</script>',
    },
    inputPorts: [{ name: "data", type: "object", label: "Data sent to the frame" }],
    outputPorts: [{ name: "onMessage", type: "object", label: "tester.emit() payload" }],
  },
  {
    widgetId: "core.ui.filter-bar",
    name: "Inputs & Filter Bar",
    title: "Inputs & Filter Bar",
    category: "ui",
    description:
      "Schema-free parameter form (text, number, select, toggle) publishing $state.<key> values.",
    icon: "sliders",
    defaultConfig: {
      columns: 3,
      liveSync: true,
      showSubmit: true,
      submitLabel: "Apply",
      fields: [
        { key: "query", label: "Query", type: "text", placeholder: "Search or filter..." },
        { key: "limit", label: "Limit", type: "number", defaultValue: 50 },
      ],
    },
    inputPorts: [],
    outputPorts: [{ name: "onSubmit", type: "object", label: "Submitted Form Values" }],
  },
  {
    widgetId: "core.ui.stat-card",
    name: "KPI Stat Card",
    title: "KPI Stat Card",
    category: "ui",
    description: "Compact metric card displaying a bound value, prefix/suffix, and status delta.",
    icon: "activity",
    defaultConfig: {
      label: "Total Items",
      value: "0",
      delta: "",
      prefix: "",
      suffix: "",
      tone: "default",
    },
    inputPorts: [
      { name: "value", type: "string", label: "Metric Value ($state.*)" },
      { name: "label", type: "string", label: "Card Label" },
      { name: "delta", type: "string", label: "Delta / Status Text" },
    ],
    outputPorts: [],
  },
  {
    widgetId: "core.ui.markdown",
    name: "Markdown & Callout",
    title: "Markdown & Callout",
    category: "ui",
    description:
      "Formatted documentation, section headers, or status callouts with {{$state.*}} interpolation.",
    icon: "file-text",
    defaultConfig: {
      variant: "card",
      content: "## Tool Guide\nConfigure parameters and run an action to view results.",
    },
    inputPorts: [{ name: "content", type: "string", label: "Markdown Content" }],
    outputPorts: [],
  },
  {
    widgetId: "core.ui.json-viewer",
    name: "JSON Tree Inspector",
    title: "JSON Tree Inspector",
    category: "ui",
    description: "Interactive searchable JSON tree & table viewer for bound action outputs.",
    icon: "braces",
    defaultConfig: { defaultExpandedDepth: 2 },
    inputPorts: [{ name: "data", type: "object", label: "JSON Payload ($state.*)" }],
    outputPorts: [],
  },
  {
    widgetId: "core.marimo-app",
    name: "Marimo Python App",
    title: "Marimo Python App",
    category: "notebook",
    description:
      "Embed an isolated reactive Marimo notebook in App Mode (code hidden) or Edit Mode.",
    icon: "file-code",
    defaultConfig: {
      notebookId: "",
      renderMode: "native",
      mode: "run",
      height: 620,
      passParams: true,
    },
    inputPorts: [{ name: "notebookId", type: "string", label: "Notebook ID override" }],
    outputPorts: [],
  },
  {
    widgetId: "core.k8s-configmap-flags",
    name: "Kubernetes ConfigMap Flag Manager",
    title: "K8s ConfigMap Flags",
    category: "monitoring",
    description:
      "Tunnel-routed Kubernetes ConfigMap inspector with searchable dropdown, visual YAML path selector, flag status toggles, and automatic workload restart & pod readiness monitoring.",
    icon: "flag",
    defaultConfig: {
      namespace: "default",
      apiMode: "auto",
      tlsVerify: true,
    },
    inputPorts: [
      { name: "url", type: "string", label: "Dashboard / API URL" },
      { name: "token", type: "string", label: "Bearer Token" },
      { name: "namespace", type: "string", label: "Namespace" },
      { name: "tunnelRoute", type: "string", label: "Tunnel Route" },
    ],
    outputPorts: [
      { name: "onConfigMapLoaded", type: "object", label: "Loaded ConfigMap" },
      { name: "onFlagApplied", type: "object", label: "Applied Update" },
      { name: "onRolloutComplete", type: "object", label: "Rollout Complete" },
    ],
  },
];

// Register built-in widgets into the default registry
registerWidgetManifest({
  widgetId: "core.sql-runner",
  name: "SQL Query Runner",
  category: "database",
  component: SqlRunnerWidget,
  inputs: {
    query: { type: "string" },
    connectionId: { type: "string" },
  },
  outputs: {
    onSelectRow: { type: "object" },
    onResult: { type: "object" },
  },
});

registerWidgetManifest({
  widgetId: "core.http-requester",
  name: "HTTP Requester",
  category: "api",
  component: HttpRequesterWidget,
  inputs: {
    url: { type: "string" },
    method: { type: "string", default: "GET" },
  },
  outputs: {
    onResponse: { type: "object" },
  },
});

registerWidgetManifest({
  widgetId: "core.metric-sparkline",
  name: "System Metric Sparkline",
  category: "monitoring",
  component: MetricSparklineWidget,
  inputs: {
    metricKey: { type: "string", default: "cpu" },
    timeWindow: { type: "string", default: "5m" },
  },
  outputs: {},
});

registerWidgetManifest({
  widgetId: "core.time-converter",
  name: "Timezone Converter",
  category: "utility",
  component: TimeConverterWidget,
  inputs: {
    sourceZone: { type: "string", default: "UTC" },
    targetZone: { type: "string", default: "Asia/Kolkata" },
    baseIsoTime: { type: "string" },
    is24Hour: { type: "boolean", default: false },
  },
  outputs: {
    onConverted: { type: "object" },
    targetTime: { type: "string" },
    offsetString: { type: "string" },
    epochSeconds: { type: "number" },
  },
});

registerWidgetManifest({
  widgetId: "core.loadtest-studio",
  name: "Distributed Load Tester",
  category: "monitoring",
  component: LoadtestStudioWidget,
  inputs: {
    targetUrl: { type: "string" },
    targetVUs: { type: "number" },
    durationSec: { type: "number" },
  },
  outputs: {
    onComplete: { type: "object" },
    currentRps: { type: "number" },
  },
});

registerWidgetManifest({
  widgetId: "core.tunnel-network",
  name: "Tunnel & Remote Networking",
  category: "api",
  component: TunnelNetworkWidget,
  inputs: {
    tunnelName: { type: "string" },
    localPort: { type: "number" },
  },
  outputs: {
    isConnected: { type: "boolean" },
    localEndpoint: { type: "string" },
  },
});

registerWidgetManifest({
  widgetId: "core.tunnel-terminal",
  name: "Tunnel Terminal",
  category: "api",
  component: TunnelTerminalWidget,
  inputs: {
    tunnelId: { type: "string" },
    command: { type: "string" },
  },
  outputs: {
    onOutput: { type: "string" },
    onExitCode: { type: "number" },
  },
});

registerWidgetManifest({
  widgetId: "core.model-selector",
  name: "Model & Effort Selector",
  category: "utility",
  component: ModelSelectorWidget,
  inputs: {
    model: { type: "string" },
    effort: { type: "string" },
  },
  outputs: {
    onSelectModel: { type: "string" },
    onPromptDispatched: { type: "object" },
  },
});

// Connector widgets: run the tool's own actions without custom React code
registerWidgetManifest({
  widgetId: "core.connector.action-button",
  name: "Action Button",
  category: "connector",
  component: ActionButtonWidget,
  inputs: { parameters: { type: "object" } },
  outputs: {
    onResult: { type: "object" },
    onError: { type: "string" },
    onLogs: { type: "object" },
  },
});

registerWidgetManifest({
  widgetId: "core.connector.data-table",
  name: "Data Table",
  category: "connector",
  component: DataTableWidget,
  inputs: { rows: { type: "object" } },
  outputs: { onSelectRow: { type: "object" } },
});

registerWidgetManifest({
  widgetId: "core.connector.stream-view",
  name: "Stream View",
  category: "connector",
  component: StreamViewWidget,
  inputs: { text: { type: "string" }, parameters: { type: "object" } },
  outputs: { onResult: { type: "object" } },
});

registerWidgetManifest({
  widgetId: "core.connector.html-sandbox",
  name: "Custom HTML UI",
  category: "connector",
  component: HtmlSandboxWidget,
  inputs: { data: { type: "object" } },
  outputs: { onMessage: { type: "object" } },
});

// Pure no-AI UI primitives
registerWidgetManifest({
  widgetId: "core.ui.filter-bar",
  name: "Inputs & Filter Bar",
  category: "ui",
  component: UiFilterBarWidget,
  inputs: {},
  outputs: { onSubmit: { type: "object" } },
});

registerWidgetManifest({
  widgetId: "core.ui.stat-card",
  name: "KPI Stat Card",
  category: "ui",
  component: UiStatCardWidget,
  inputs: {
    value: { type: "string" },
    label: { type: "string" },
    delta: { type: "string" },
  },
  outputs: {},
});

registerWidgetManifest({
  widgetId: "core.ui.markdown",
  name: "Markdown & Callout",
  category: "ui",
  component: UiMarkdownWidget,
  inputs: { content: { type: "string" } },
  outputs: {},
});

registerWidgetManifest({
  widgetId: "core.ui.json-viewer",
  name: "JSON Tree Inspector",
  category: "ui",
  component: UiJsonViewerWidget,
  inputs: { data: { type: "object" } },
  outputs: {},
});

// Embedded Marimo Reactive App
registerWidgetManifest({
  widgetId: "core.marimo-app",
  name: "Marimo Python App",
  category: "notebook",
  component: MarimoAppWidget,
  inputs: { notebookId: { type: "string" } },
  outputs: {},
});

// Register platform tool embeds
registerWidgetManifest({
  widgetId: "platform.api-studio",
  name: "API Studio & OpenAPI Mock",
  category: "api",
  component: PlatformEmbedWidget,
  inputs: {},
  outputs: {},
});

registerWidgetManifest({
  widgetId: "platform.workbook",
  name: "Private Database Workbook",
  category: "database",
  component: PlatformEmbedWidget,
  inputs: {},
  outputs: {},
});

registerWidgetManifest({
  widgetId: "platform.loadtest",
  name: "Distributed Load Tester",
  category: "monitoring",
  component: PlatformEmbedWidget,
  inputs: {},
  outputs: {},
});

registerWidgetManifest({
  widgetId: "core.k8s-configmap-flags",
  name: "Kubernetes ConfigMap Flag Manager",
  category: "monitoring",
  component: K8sConfigMapFlagsWidget,
  inputs: {
    url: { type: "string" },
    token: { type: "string" },
    namespace: { type: "string", default: "default" },
    tunnelRoute: { type: "string", default: "direct" },
  },
  outputs: {
    onConfigMapLoaded: { type: "object" },
    onFlagApplied: { type: "object" },
    onRolloutComplete: { type: "object" },
  },
});

export function getWidgetCatalog(): WidgetCatalogItem[] {
  return BUILTIN_WIDGET_CATALOG;
}

export function getWidgetCatalogItem(widgetId: string): WidgetCatalogItem | undefined {
  return BUILTIN_WIDGET_CATALOG.find((item) => item.widgetId === widgetId);
}
