import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { WidgetInstanceNode } from "@/features/tools/ast";
import { ToolStateProvider } from "@/features/tools/engine/state";
import {
  HttpRequesterWidget,
  LoadtestStudioWidget,
  ModelSelectorWidget,
  SqlRunnerWidget,
  TimeConverterWidget,
  TunnelNetworkWidget,
  WidgetDensityToggle,
} from "@/features/tools/widgets";

describe("Tool Multi-Density View Modes (Small, Large, Expanded)", () => {
  describe("WidgetDensityToggle Component", () => {
    test("renders density buttons for small, large, and expanded", () => {
      const html = renderToString(<WidgetDensityToggle density="large" onChange={() => {}} />);
      expect(html).toContain("toggle-density-small");
      expect(html).toContain("toggle-density-large");
      expect(html).toContain("toggle-density-expanded");
      expect(html).toContain("Small");
      expect(html).toContain("Large");
      expect(html).toContain("Expanded");
    });
  });

  describe("LoadtestStudioWidget Density Modes", () => {
    test("renders small glance tile with key KPIs and run button", () => {
      const html = renderToString(<LoadtestStudioWidget density="small" />);
      expect(html).toContain("Load Tester");
      expect(html).toContain("RPS");
      expect(html).toContain("p95");
      expect(html).toContain("Errors");
      expect(html).toContain("Run Test");
    });

    test("renders large standard card with inputs and range slider", () => {
      const html = renderToString(<LoadtestStudioWidget density="large" />);
      expect(html).toContain("Load Tester");
      expect(html).toContain("Endpoint URL");
      expect(html).toContain("Virtual Users (VUs)");
      expect(html).toContain("100 VUs");
    });

    test("renders expanded studio workbench with worker cluster and throughput curve", () => {
      const html = renderToString(<LoadtestStudioWidget density="expanded" />);
      expect(html).toContain("Distributed Load Testing Studio");
      expect(html).toContain("Cluster Mode (3 Workers)");
      expect(html).toContain("Distributed Worker Nodes");
      expect(html).toContain("worker-us-east-1a");
      expect(html).toContain("Real-Time Throughput Curve");
    });
  });

  describe("TunnelNetworkWidget Density Modes", () => {
    test("renders small glance tile with hops and connection state", () => {
      const html = renderToString(<TunnelNetworkWidget density="small" />);
      expect(html).toContain("Tunnel Network");
      expect(html).toContain("Connected");
      expect(html).toContain("hops");
      expect(html).toContain("Latency");
      expect(html).toContain("Disconnect");
    });

    test("renders large standard card with hop flow breadcrumbs and port copy", () => {
      const html = renderToString(<TunnelNetworkWidget density="large" />);
      expect(html).toContain("Remote Networking");
      expect(html).toContain("Active Tunnel Connection");
      expect(html).toContain("Local");
      expect(html).toContain("Relay");
      expect(html).toContain("Remote");
      expect(html).toContain("Ping Test");
    });

    test("renders expanded studio topology with 4-hop architecture and routes table", () => {
      const html = renderToString(<TunnelNetworkWidget density="expanded" />);
      expect(html).toContain("Remote Networking Topology");
      expect(html).toContain("Encrypted Hop Route Architecture");
      expect(html).toContain("Registered Tunnel Endpoints");
      expect(html).toContain("mTLS 1.3");
      expect(html).toContain("PostgreSQL Production");
    });
  });

  describe("SqlRunnerWidget Density Modes", () => {
    const mockSqlNode: WidgetInstanceNode = {
      id: "test_sql",
      type: "widget",
      widgetId: "core.sql-runner",
      title: "SQL Query Runner",
      config: { query: "SELECT 1 as id, 'Alice' as name;" },
    };

    test("renders small glance tile with connection info and quick run", () => {
      const html = renderToString(
        <ToolStateProvider>
          <SqlRunnerWidget node={mockSqlNode} density="small" />
        </ToolStateProvider>,
      );
      expect(html).toContain("Database Workbench");
      expect(html).toContain("Connected (42 conns)");
      expect(html).toContain("Run");
    });

    test("renders large interactive card with query textarea and execute button", () => {
      const html = renderToString(
        <ToolStateProvider>
          <SqlRunnerWidget node={mockSqlNode} density="large" />
        </ToolStateProvider>,
      );
      expect(html).toContain("SQL Query Runner");
      expect(html).toContain("Enter SQL query...");
      expect(html).toContain("Run Query");
    });

    test("renders expanded studio workbench with schema explorer and SQL statement area", () => {
      const html = renderToString(
        <ToolStateProvider>
          <SqlRunnerWidget node={mockSqlNode} density="expanded" />
        </ToolStateProvider>,
      );
      expect(html).toContain("Database &amp; SQL Query Workbench");
      expect(html).toContain("Schema Explorer");
      expect(html).toContain("users");
      expect(html).toContain("orders");
      expect(html).toContain("api_keys");
    });
  });

  describe("HttpRequesterWidget Density Modes", () => {
    const mockHttpNode: WidgetInstanceNode = {
      id: "test_http",
      type: "widget",
      widgetId: "core.http-requester",
      title: "HTTP Requester",
      config: { method: "GET", url: "https://api.test/health" },
    };

    test("renders small glance tile with method badge and send button", () => {
      const html = renderToString(
        <ToolStateProvider>
          <HttpRequesterWidget node={mockHttpNode} density="small" />
        </ToolStateProvider>,
      );
      expect(html).toContain("HTTP Requester");
      expect(html).toContain("REST");
      expect(html).toContain("Send");
    });

    test("renders large interactive card with method dropdown and endpoint input", () => {
      const html = renderToString(
        <ToolStateProvider>
          <HttpRequesterWidget node={mockHttpNode} density="large" />
        </ToolStateProvider>,
      );
      expect(html).toContain("HTTP Requester");
      expect(html).toContain("http-send-button");
      expect(html).toContain("https://api.test/health");
    });

    test("renders expanded studio workbench with request body tabs and zero-CORS proxy", () => {
      const html = renderToString(
        <ToolStateProvider>
          <HttpRequesterWidget node={mockHttpNode} density="expanded" />
        </ToolStateProvider>,
      );
      expect(html).toContain("API Client &amp; Proxy Studio");
      expect(html).toContain("Zero-CORS Proxy Active");
      expect(html).toContain("Request Body (JSON)");
      expect(html).toContain("Headers");
    });
  });

  describe("ModelSelectorWidget Density Modes", () => {
    test("renders small glance tile with active model pill and test prompt button", () => {
      const html = renderToString(<ModelSelectorWidget density="small" />);
      expect(html).toContain("AI Model Console");
      expect(html).toContain("GPT-5");
      expect(html).toContain("Test Prompt");
    });

    test("renders large standard input group with model and effort selector dropdowns", () => {
      const html = renderToString(<ModelSelectorWidget density="large" />);
      expect(html).toContain("Model &amp; Reasoning Selector");
      expect(html).toContain("Ask the agent to change your code...");
      expect(html).toContain("GPT-5");
      expect(html).toContain("Effort");
    });

    test("renders expanded studio workbench with system instructions and model generation output", () => {
      const html = renderToString(<ModelSelectorWidget density="expanded" />);
      expect(html).toContain("AI Model &amp; Reasoning Studio");
      expect(html).toContain("System Instructions");
      expect(html).toContain("User Test Prompt");
      expect(html).toContain("Model Generation Output");
    });
  });

  describe("TimeConverterWidget Density Modes", () => {
    test("renders small dual-clock glance tile with city pair and copy time", () => {
      const html = renderToString(
        <TimeConverterWidget
          density="small"
          inputs={{
            sourceZone: "UTC",
            targetZone: "Asia/Kolkata",
          }}
        />,
      );
      expect(html).toContain("Time Converter");
      expect(html).toContain("Copy Time");
    });

    test("renders expanded studio workbench with 24-hour timeline scrubber and presets", () => {
      const html = renderToString(
        <TimeConverterWidget
          density="expanded"
          inputs={{
            sourceZone: "UTC",
            targetZone: "Asia/Kolkata",
          }}
        />,
      );
      expect(html).toContain("Global Timezone Conversion Studio");
      expect(html).toContain("Interactive 24-Hour Scrubbing Timeline");
      expect(html).toContain("Cluster Presets:");
      expect(html).toContain("Global Hubs");
      expect(html).toContain("Americas");
    });
  });
});
