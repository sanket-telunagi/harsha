import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { CustomToolSummary } from "../../src/features/tools/api";
import { ToolStateProvider } from "../../src/features/tools/engine/state";
import { CreateToolModal } from "../../src/features/tools/gallery/create-tool-modal";
import { PlatformToolsTab } from "../../src/features/tools/gallery/platform-tools-tab";
import { PrivateToolsTab } from "../../src/features/tools/gallery/private-tools-tab";
import {
  BUILTIN_WIDGET_CATALOG,
  DEFAULT_WIDGET_REGISTRY,
  getWidgetCatalog,
  getWidgetCatalogItem,
} from "../../src/features/tools/registry";
import { HttpRequesterWidget } from "../../src/features/tools/widgets/http-requester";
import { MetricSparklineWidget } from "../../src/features/tools/widgets/metric-sparkline";
import { SqlRunnerWidget } from "../../src/features/tools/widgets/sql-runner";

describe("Milestones 3, 4 & 6: Built-in Widgets, Registry, and Gallery Views", () => {
  test("Widget Registry catalogs and registers all built-in reference widgets", () => {
    const catalog = getWidgetCatalog();
    expect(catalog.length).toBeGreaterThanOrEqual(3);

    const sqlRunner = getWidgetCatalogItem("core.sql-runner");
    expect(sqlRunner).toBeDefined();
    expect(sqlRunner?.category).toBe("database");
    expect(sqlRunner?.inputPorts.some((p) => p.name === "query")).toBe(true);
    expect(sqlRunner?.outputPorts.some((p) => p.name === "onSelectRow")).toBe(true);

    const httpRequester = getWidgetCatalogItem("core.http-requester");
    expect(httpRequester).toBeDefined();
    expect(httpRequester?.category).toBe("api");
    expect(httpRequester?.inputPorts.some((p) => p.name === "url")).toBe(true);

    const metricSparkline = getWidgetCatalogItem("core.metric-sparkline");
    expect(metricSparkline).toBeDefined();
    expect(metricSparkline?.category).toBe("monitoring");

    // Check DEFAULT_WIDGET_REGISTRY has components
    expect(DEFAULT_WIDGET_REGISTRY["core.sql-runner"]).toBeDefined();
    expect(DEFAULT_WIDGET_REGISTRY["core.http-requester"]).toBeDefined();
    expect(DEFAULT_WIDGET_REGISTRY["core.metric-sparkline"]).toBeDefined();
  });

  test("SqlRunnerWidget renders query textarea and run button inside ToolStateProvider", () => {
    const node = {
      id: "test_sql",
      type: "widget" as const,
      widgetId: "core.sql-runner",
      title: "Custom DB Explorer",
      config: { query: "SELECT * FROM orders WHERE total > 100;" },
      inputBindings: {},
      outputBindings: {},
    };

    const html = renderToString(
      <ToolStateProvider>
        <SqlRunnerWidget node={node} />
      </ToolStateProvider>,
    );

    expect(html).toContain('data-testid="widget-test_sql"');
    expect(html).toContain("Custom DB Explorer");
    expect(html).toContain("Run Query");
    expect(html).toContain("SELECT * FROM orders WHERE total &gt; 100;");
  });

  test("HttpRequesterWidget renders REST method selector and endpoint input", () => {
    const node = {
      id: "test_http",
      type: "widget" as const,
      widgetId: "core.http-requester",
      title: "Healthcheck Dispatcher",
      config: { method: "POST", url: "https://service.internal/v1/ping" },
      inputBindings: {},
      outputBindings: {},
    };

    const html = renderToString(
      <ToolStateProvider>
        <HttpRequesterWidget node={node} />
      </ToolStateProvider>,
    );

    expect(html).toContain('data-testid="widget-test_http"');
    expect(html).toContain("Healthcheck Dispatcher");
    expect(html).toContain("https://service.internal/v1/ping");
    expect(html).toContain("Send");
  });

  test("MetricSparklineWidget renders SVG visualization and stats", () => {
    const node = {
      id: "test_metric",
      type: "widget" as const,
      widgetId: "core.metric-sparkline",
      title: "Cluster CPU Metrics",
      config: { metricKey: "cpu", timeWindow: "5m" },
      inputBindings: {},
      outputBindings: {},
    };

    const html = renderToString(
      <ToolStateProvider>
        <MetricSparklineWidget node={node} />
      </ToolStateProvider>,
    );

    expect(html).toContain('data-testid="widget-test_metric"');
    expect(html).toContain("Cluster CPU Metrics");
    expect(html).toContain("<svg");
    expect(html).toContain("min:");
    expect(html).toContain("avg:");
    expect(html).toContain("max:");
  });

  test("CreateToolModal renders inputs, template cards, and privacy selector", () => {
    const html = renderToString(
      <CreateToolModal
        isOpen={true}
        onClose={() => {}}
        onCreated={() => {}}
        initialWidgetId="core.sql-runner"
      />,
    );

    expect(html).toContain('data-testid="create-tool-modal"');
    expect(html).toContain("Create Custom Tool");
    expect(html).toContain("Private");
    expect(html).toContain("Team Workspace");
    expect(html).toContain("Vertical Stack");
    expect(html).toContain("Side-by-Side Split");
    expect(html).toContain("Dashboard Grid");
    expect(html).toContain('data-testid="confirm-create-tool"');
  });

  test("PrivateToolsTab renders tool cards with privacy badges and action buttons", () => {
    const sampleTools: CustomToolSummary[] = [
      {
        id: "tool_alpha",
        name: "Security Triage Tool",
        description: "Monitors audit events and runs health checks",
        icon: "wrench",
        visibility: "private",
        owner_user_id: "usr_alice",
        team_id: "team_1",
        created_at: "2026-11-05T12:00:00Z",
        updated_at: "2026-11-05T14:30:00Z",
        can_edit: true,
        is_owner: true,
      },
      {
        id: "tool_beta",
        name: "Shared DB Inspector",
        description: "Team-wide query runner",
        icon: "database",
        visibility: "team",
        owner_user_id: "usr_bob",
        team_id: "team_1",
        created_at: "2026-11-05T10:00:00Z",
        updated_at: "2026-11-05T11:00:00Z",
        can_edit: false,
        is_owner: false,
      },
    ];

    const html = renderToString(
      <PrivateToolsTab
        tools={sampleTools}
        isLoading={false}
        onRefresh={() => {}}
        onCreateOpen={() => {}}
      />,
    );

    expect(html).toContain('data-testid="private-tools-grid"');
    expect(html).toContain("Security Triage Tool");
    expect(html).toContain("Private");
    expect(html).toContain("Shared DB Inspector");
    expect(html).toContain("Team");
  });

  test("PrivateToolsTab renders empty state when no tools exist", () => {
    const html = renderToString(
      <PrivateToolsTab tools={[]} isLoading={false} onRefresh={() => {}} onCreateOpen={() => {}} />,
    );

    expect(html).toContain('data-testid="private-tools-empty-state"');
    expect(html).toContain("No Custom Tools Yet");
    expect(html).toContain("Create Your First Tool");
  });

  test("PlatformToolsTab renders catalog with Add to Custom Tool actions", () => {
    const html = renderToString(<PlatformToolsTab onAddToCustomTool={() => {}} />);

    expect(html).toContain('data-testid="platform-tools-grid"');
    expect(html).toContain("SQL Query Runner");
    expect(html).toContain("HTTP Requester");
    expect(html).toContain("System Metric Sparkline");
    expect(html).toContain("API Studio &amp; OpenAPI Mock");
    expect(html).toContain("Add to Custom Tool");
  });
});
