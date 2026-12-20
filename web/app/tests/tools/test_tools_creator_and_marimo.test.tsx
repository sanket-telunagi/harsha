import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { ContainerInstanceNode, WidgetInstanceNode } from "../../src/features/tools/ast";
import { PropertyInspector } from "../../src/features/tools/canvas/property-inspector";
import {
  collectAvailableBindings,
  WiringEditor,
} from "../../src/features/tools/canvas/wiring-editor";
import { buildSandboxDocument } from "../../src/features/tools/engine/micro-sandbox";
import { ToolStateProvider } from "../../src/features/tools/engine/state";
import { resolveToolNewTabUrl } from "../../src/features/tools/api";
import { AvailableToolsTab } from "../../src/features/tools/gallery/available-tools-tab";
import { BentoToolsTab } from "../../src/features/tools/gallery/bento-tools-tab";
import { CreateToolModal } from "../../src/features/tools/gallery/create-tool-modal";
import { MarimoNotebooksTab } from "../../src/features/tools/gallery/marimo-notebooks-tab";
import { PrivateToolsTab } from "../../src/features/tools/gallery/private-tools-tab";
import { ToolSidePanel } from "../../src/features/tools/gallery/tool-side-panel";
import { DEFAULT_WIDGET_REGISTRY, getWidgetCatalogItem } from "../../src/features/tools/registry";
import {
  MarimoAppWidget,
  NativeMarimoBlocks,
  ToolRenderContext,
} from "../../src/features/tools/widgets/marimo-app";
import {
  UiFilterBarWidget,
  UiJsonViewerWidget,
  UiMarkdownWidget,
  UiStatCardWidget,
} from "../../src/features/tools/widgets/ui-primitives";

describe("no-AI tools creator, UI primitives, and Marimo integration", () => {
  test("registers core.ui.* and core.marimo-app widgets in catalog and registry", () => {
    for (const id of [
      "core.ui.filter-bar",
      "core.ui.stat-card",
      "core.ui.markdown",
      "core.ui.json-viewer",
      "core.marimo-app",
    ]) {
      expect(getWidgetCatalogItem(id)).toBeDefined();
      expect(DEFAULT_WIDGET_REGISTRY[id]).toBeDefined();
    }
    expect(getWidgetCatalogItem("core.marimo-app")?.category).toBe("notebook");
  });

  test("renders pure UI primitive widgets inside ToolStateProvider", () => {
    const filterHtml = renderToString(
      <ToolStateProvider>
        <UiFilterBarWidget
          node={{
            id: "f1",
            type: "widget",
            widgetId: "core.ui.filter-bar",
            title: "Query Controls",
            config: {
              columns: 2,
              submitLabel: "Search",
              fields: [
                { key: "env", label: "Environment", type: "select", options: ["prod", "staging"] },
                { key: "limit", label: "Limit", type: "number", defaultValue: 50 },
              ],
            },
          }}
        />
      </ToolStateProvider>,
    );
    expect(filterHtml).toContain("Query Controls");
    expect(filterHtml).toContain('data-testid="filter-field-env"');
    expect(filterHtml).toContain('data-testid="filter-field-limit"');
    expect(filterHtml).toContain("Search");

    const statHtml = renderToString(
      <ToolStateProvider initialValues={{ active_pods: 42 }}>
        <UiStatCardWidget
          node={{
            id: "s1",
            type: "widget",
            widgetId: "core.ui.stat-card",
            config: { label: "Active Pods", delta: "Healthy", tone: "success" },
            inputBindings: { value: "$state.active_pods" },
          }}
        />
      </ToolStateProvider>,
    );
    expect(statHtml).toContain("Active Pods");
    expect(statHtml).toContain("42");
    expect(statHtml).toContain("Healthy");

    const mdHtml = renderToString(
      <ToolStateProvider initialValues={{ cluster: "us-east-1" }}>
        <UiMarkdownWidget
          node={{
            id: "m1",
            type: "widget",
            widgetId: "core.ui.markdown",
            title: "Target",
            config: { variant: "info" },
            inputBindings: { content: "## Cluster {{$state.cluster}}" },
          }}
        />
      </ToolStateProvider>,
    );
    expect(mdHtml).toContain("Cluster us-east-1");

    const jsonHtml = renderToString(
      <ToolStateProvider initialValues={{ payload: { ok: true, count: 3 } }}>
        <UiJsonViewerWidget
          node={{
            id: "j1",
            type: "widget",
            widgetId: "core.ui.json-viewer",
            title: "Payload",
            inputBindings: { data: "$state.payload" },
          }}
        />
      </ToolStateProvider>,
    );
    expect(jsonHtml).toContain("Payload");
    expect(jsonHtml).toContain("count");
  });

  test("MarimoAppWidget renders setup placeholder when unconfigured and preview card in builder edit mode", () => {
    const emptyHtml = renderToString(
      <ToolStateProvider>
        <MarimoAppWidget
          node={{
            id: "nb_empty",
            type: "widget",
            widgetId: "core.marimo-app",
            config: { notebookId: "" },
          }}
        />
      </ToolStateProvider>,
    );
    expect(emptyHtml).toContain("Select a Marimo notebook");

    const editHtml = renderToString(
      <ToolRenderContext.Provider value={{ builderEditMode: true }}>
        <ToolStateProvider>
          <MarimoAppWidget
            node={{
              id: "nb_1",
              type: "widget",
              widgetId: "core.marimo-app",
              title: "Billing Diagnostics",
              config: {
                notebookId: "019a0000-0000-7000-8000-000000000001",
                mode: "run",
                height: 500,
              },
            }}
          />
        </ToolStateProvider>
      </ToolRenderContext.Provider>,
    );
    expect(editHtml).toContain("Billing Diagnostics");
    expect(editHtml).toContain("mode: run");
    expect(editHtml).toContain("Live Preview");

    const nativeEditHtml = renderToString(
      <ToolRenderContext.Provider value={{ builderEditMode: true }}>
        <ToolStateProvider>
          <MarimoAppWidget
            node={{
              id: "nb_2",
              type: "widget",
              widgetId: "core.marimo-app",
              title: "Billing Diagnostics Native",
              config: {
                notebookId: "019a0000-0000-7000-8000-000000000001",
                mode: "run",
                renderMode: "native",
                height: 500,
              },
            }}
          />
        </ToolStateProvider>
      </ToolRenderContext.Provider>,
    );
    expect(nativeEditHtml).toContain("mode: native-ui");
  });

  test("buildSandboxDocument injects Harsha theme CSS while preserving CSP", () => {
    const darkDoc = buildSandboxDocument('<div class="card">Hi</div>', { theme: "dark" });
    expect(darkDoc).toContain('html class="dark"');
    expect(darkDoc).toContain("default-src 'none'");
    expect(darkDoc).toContain("--bg: #09090b");
    expect(darkDoc).toContain(".btn-primary");
  });

  test("PropertyInspector renders editors for connector, UI, and Marimo widgets", () => {
    const cases: Array<[WidgetInstanceNode, string]> = [
      [
        {
          id: "w1",
          type: "widget",
          widgetId: "core.connector.action-button",
          config: { action: "list_pods", label: "Load" },
        },
        'data-testid="inspector-action-button"',
      ],
      [
        {
          id: "w2",
          type: "widget",
          widgetId: "core.connector.data-table",
          config: { path: "pods", columns: ["name", "phase"] },
        },
        'data-testid="inspector-data-table"',
      ],
      [
        {
          id: "w3",
          type: "widget",
          widgetId: "core.connector.stream-view",
          config: { action: "tail_logs", intervalSeconds: 5 },
        },
        'data-testid="inspector-stream-view"',
      ],
      [
        {
          id: "w4",
          type: "widget",
          widgetId: "core.connector.html-sandbox",
          config: { html: "<b>hi</b>", height: 320 },
        },
        'data-testid="inspector-html-sandbox"',
      ],
      [
        {
          id: "w5",
          type: "widget",
          widgetId: "core.ui.filter-bar",
          config: { fields: [{ key: "q", label: "Query", type: "text" }] },
        },
        'data-testid="inspector-filter-bar"',
      ],
      [
        {
          id: "w6",
          type: "widget",
          widgetId: "core.marimo-app",
          config: { notebookId: "nb-1", mode: "run", height: 600 },
        },
        'data-testid="inspector-marimo-app"',
      ],
    ];

    for (const [node, expected] of cases) {
      const html = renderToString(
        <PropertyInspector
          selectedNode={node}
          onUpdateNode={() => {}}
          onDeleteNode={() => {}}
          isRoot={false}
          availableActions={["run", "list_pods", "tail_logs"]}
        />,
      );
      expect(html).toContain(expected);
    }
  });

  test("WiringEditor discovers sibling filter-bar fields, outputs, and vault variables", () => {
    const root: ContainerInstanceNode = {
      id: "root",
      type: "container",
      containerType: "stack",
      props: {},
      children: [
        {
          id: "f1",
          type: "widget",
          widgetId: "core.ui.filter-bar",
          title: "Filters",
          config: { fields: [{ key: "namespace", label: "Namespace", type: "text" }] },
        },
        {
          id: "btn1",
          type: "widget",
          widgetId: "core.connector.action-button",
          title: "Fetch",
          outputBindings: { onResult: "$state.pods" },
        },
        {
          id: "tbl1",
          type: "widget",
          widgetId: "core.connector.data-table",
          title: "Table",
        },
      ],
    };

    const suggestions = collectAvailableBindings(
      root,
      { api_url: { type: "string", defaultValue: "https://k8s.local" } },
      "tbl1",
    );
    expect(suggestions.map((s) => s.expr)).toEqual([
      "$vars.api_url",
      "$state.namespace",
      "$state.pods",
    ]);

    const wiringHtml = renderToString(
      <WiringEditor
        selectedNode={root.children[2]!}
        onUpdateNode={() => {}}
        rootNode={root}
        variables={{ api_url: { type: "string" } }}
      />,
    );
    expect(wiringHtml).toContain('data-testid="wiring-suggestions"');
    expect(wiringHtml).toContain("$state.namespace");
    expect(wiringHtml).toContain("$state.pods");
    expect(wiringHtml).toContain("$vars.api_url");
  });

  test("CreateToolModal renders no-AI and Marimo starter templates", () => {
    const html = renderToString(
      <CreateToolModal isOpen={true} onClose={() => {}} onCreated={() => {}} />,
    );
    expect(html).toContain("Action + Table Console");
    expect(html).toContain("Marimo Python App");
    expect(html).toContain("Custom HTML + Python UI");
    expect(html).toContain("Vertical Stack");
    expect(html).toContain("Side-by-Side Split");
    expect(html).toContain("Dashboard Grid");
    expect(html).toContain("Timezone Converter");
  });

  test("MarimoAppWidget defaults to native headless UI (no iframe) and supports inspector toggle", () => {
    const marimoNode: WidgetInstanceNode = {
      id: "m1",
      type: "widget",
      widgetId: "core.marimo-app",
      title: "Interactive Analyzer",
      config: { notebookId: "nb-123", mode: "run", renderMode: "native", height: 520 },
    };

    const html = renderToString(
      <ToolRenderContext.Provider value={{ builderEditMode: false }}>
        <ToolStateProvider>
          <MarimoAppWidget node={marimoNode} />
        </ToolStateProvider>
      </ToolRenderContext.Provider>,
    );
    expect(html).not.toContain("<iframe");
    expect(html).toContain('data-testid="marimo-mode-native-m1"');
    expect(html).toContain('data-testid="marimo-mode-iframe-m1"');
    expect(html).toContain('data-testid="marimo-headless-rerun-m1"');
    expect(html).toContain("Native UI");
    expect(html).toContain("Marimo App");

    const inspectorHtml = renderToString(
      <PropertyInspector
        selectedNode={marimoNode}
        onUpdateNode={() => {}}
        onDeleteNode={() => {}}
        isRoot={false}
      />,
    );
    expect(inspectorHtml).toContain('data-testid="inspector-marimo-rendermode"');
  });

  test("NativeMarimoBlocks renders stats, callouts, markdown, table, json, and tabs natively", () => {
    const html = renderToString(
      <NativeMarimoBlocks
        blocks={[
          { type: "stat", label: "Active Pods", value: "12", caption: "+2 healthy" },
          { type: "callout", kind: "info", text: "All clusters operational" },
          { type: "markdown", text: "### Summary Report" },
          {
            type: "table",
            rows: [{ name: "api-1", status: "Ready" }],
          },
          { type: "json", data: { region: "us-east-1" } },
          {
            type: "tabs",
            tabs: [{ label: "Overview", blocks: [{ type: "text", text: "Everything OK" }] }],
          },
        ]}
      />,
    );
    expect(html).not.toContain("<iframe");
    expect(html).toContain("Active Pods");
    expect(html).toContain("All clusters operational");
    expect(html).toContain("Summary Report");
    expect(html).toContain("api-1");
    expect(html).toContain("us-east-1");
    expect(html).toContain("Overview");
  });

  test("OpenCode-style side-by-side ToolSidePanel and gallery side buttons render cleanly", () => {
    const panelHtml = renderToString(
      <ToolSidePanel toolId="tool_alpha" onClose={() => {}} onOpenModal={() => {}} />,
    );
    expect(panelHtml).toContain('data-testid="tool-side-panel"');

    const sampleTools = [
      {
        id: "tool_alpha",
        name: "Cluster Health",
        description: "Quick side panel check",
        icon: "activity",
        visibility: "private" as const,
        gridColSpan: 1,
        gridRowSpan: 1,
        defaultLaunchMode: "glance" as const,
        canEdit: true,
        isOwner: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ];

    const bentoHtml = renderToString(
      <BentoToolsTab
        tools={sampleTools}
        isLoading={false}
        onRefresh={() => {}}
        onCreateOpen={() => {}}
        onLaunchModal={() => {}}
        onLaunchNewTab={() => {}}
        onOpenSidePanel={() => {}}
      />,
    );
    expect(bentoHtml).toContain('data-testid="bento-side-tool_alpha"');

    const privateHtml = renderToString(
      <PrivateToolsTab
        tools={sampleTools}
        isLoading={false}
        onRefresh={() => {}}
        onCreateOpen={() => {}}
        onOpenSidePanel={() => {}}
      />,
    );
    expect(privateHtml).toContain('data-testid="side-tool-btn-tool_alpha"');
    expect(privateHtml).not.toContain("🔒");
    expect(bentoHtml).not.toContain("gloss-specular");
  });

  test("Polished Tool Library and CreateToolModal omit duplicate search and show Blueprint Preview", () => {
    const libraryHtml = renderToString(
      <AvailableToolsTab
        searchQuery=""
        onSearchChange={() => {}}
        onAddToCustomTool={() => {}}
        onOpenSidePanel={() => {}}
      />,
    );
    expect(libraryHtml).not.toContain('data-testid="available-tools-search-input"');
    expect(libraryHtml).toContain('data-testid="btn-side-library-time-converter"');
    expect(libraryHtml).not.toContain("Claimable Balance Ledger");

    const createHtml = renderToString(
      <CreateToolModal isOpen={true} onClose={() => {}} onCreated={() => {}} />,
    );
    expect(createHtml).toContain("Blueprint Preview");
    expect(createHtml).not.toContain("Private to Me 🔒");
    expect(createHtml).not.toContain("btn-gloss-primary");
  });

  test("MarimoNotebooksTab renders cleanly and resolveToolNewTabUrl opens full Marimo UI in-process by default", () => {
    const tabHtml = renderToString(<MarimoNotebooksTab searchQuery="" />);
    expect(tabHtml).toContain('data-testid="marimo-notebooks-tab"');
    expect(tabHtml).toContain('data-testid="marimo-tab-new-notebook-btn"');
    expect(tabHtml).toContain("In-Process");
    expect(tabHtml).toContain("External Server");

    const linkedUrl = resolveToolNewTabUrl("tool_1", {
      id: "tool_1",
      name: "Marimo Tool",
      description: "",
      icon: "file-code",
      visibility: "private",
      variables: {},
      layout: {
        id: "root",
        type: "container",
        containerType: "stack",
        props: {},
        children: [
          {
            id: "w1",
            type: "widget",
            widgetId: "core.marimo-app",
            config: { notebookId: "nb-abc", mode: "edit" },
          },
        ],
      },
    });
    expect(linkedUrl).toBe("/api/marimo/notebooks/nb-abc/edit/");

    const standaloneUrl = resolveToolNewTabUrl("tool_2", {
      id: "tool_2",
      name: "Regular Tool",
      description: "",
      icon: "wrench",
      visibility: "private",
      variables: {},
      layout: {
        id: "root",
        type: "container",
        containerType: "stack",
        props: {},
        children: [],
      },
    });
    expect(standaloneUrl).toBe("/tools/tool_2?standalone=1");
  });
});
