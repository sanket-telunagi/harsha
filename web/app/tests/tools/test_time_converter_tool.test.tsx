import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React from "react";
import { renderToString } from "react-dom/server";
import { ToolStateProvider } from "../../src/features/tools/engine/state";
import { WidgetOutlet } from "../../src/features/tools/engine/widget-outlet";
import { AvailableToolsTab } from "../../src/features/tools/gallery/available-tools-tab";
import { BUILTIN_WIDGET_CATALOG, DEFAULT_WIDGET_REGISTRY } from "../../src/features/tools/registry";
import { TimeConverterWidget } from "../../src/features/tools/widgets/time-converter";

describe("Timezone Converter Tool & Widget Suite", () => {
  test("core.time-converter is registered in catalog and registry manifest", () => {
    const catalogItem = BUILTIN_WIDGET_CATALOG.find((w) => w.widgetId === "core.time-converter");
    expect(catalogItem).toBeDefined();
    expect(catalogItem?.name).toBe("Timezone Converter");
    expect(catalogItem?.category).toBe("utility");
    expect(catalogItem?.icon).toBe("clock");
    expect(catalogItem?.defaultConfig.defaultSourceZone).toBe("UTC");
    expect(catalogItem?.defaultConfig.defaultTargetZone).toBe("Asia/Kolkata");

    const registered = DEFAULT_WIDGET_REGISTRY["core.time-converter"];
    expect(registered).toBeDefined();
    expect(registered?.widgetId).toBe("core.time-converter");
    expect(registered?.category).toBe("utility");
    expect(registered?.component).toBe(TimeConverterWidget);
  });

  test("TimeConverterWidget renders standalone with default timezones and world hubs", () => {
    const html = renderToString(
      <TimeConverterWidget
        inputs={{
          sourceZone: "UTC",
          targetZone: "Asia/Kolkata",
          baseIsoTime: "2026-11-06T12:00:00.000Z",
          is24Hour: false,
        }}
      />,
    );

    expect(html).toContain("Timezone Converter");
    expect(html).toContain("From Timezone");
    expect(html).toContain("To Target Timezone");
    // 12:00 UTC -> 17:30 IST = 05:30 PM
    expect(html).toContain("05:30 PM");
    expect(html).toContain("UTC+05:30");
    expect(html).toContain("Mumbai");
    expect(html).toContain("Today");
    // World clock previews
    expect(html).toContain("GLOBAL TIME MAP");
    expect(html).toContain("London");
    expect(html).toContain("Tokyo");
    expect(html).toContain("New York");
  });

  test("TimeConverterWidget renders accurately in 24-hour mode", () => {
    const html = renderToString(
      <TimeConverterWidget
        inputs={{
          sourceZone: "UTC",
          targetZone: "Asia/Tokyo",
          baseIsoTime: "2026-11-06T12:00:00.000Z",
          is24Hour: true,
        }}
      />,
    );

    // 12:00 UTC + 9h = 21:00
    expect(html).toContain("21:00");
    expect(html).toContain("UTC+09:00");
    expect(html).toContain("Tokyo");
  });

  test("In-tree tool package tool.json is valid and renders via ToolStateProvider & WidgetOutlet", () => {
    const toolJsonPath = resolve(__dirname, "../../../../tools/time-converter/tool.json");
    const toolJsonContent = readFileSync(toolJsonPath, "utf-8");
    const toolDef = JSON.parse(toolJsonContent);

    expect(toolDef.name).toBe("Timezone Converter");
    expect(toolDef.icon).toBe("clock");
    expect(toolDef.id).toBe("time-converter");
    expect(toolDef.gridColSpan).toBe(3);
    expect(toolDef.gridRowSpan).toBe(2);
    expect(toolDef.defaultLaunchMode).toBe("glance");
    expect(toolDef.backendScript?.runtime).toBe("python");
    expect(toolDef.backendScript?.code).toContain("ZoneInfo");

    // Mount AST tree
    const html = renderToString(
      <ToolStateProvider
        initialVars={{
          source_timezone: "UTC",
          target_timezone: "America/New_York",
        }}
      >
        <WidgetOutlet node={toolDef.layout} />
      </ToolStateProvider>,
    );

    expect(html).toContain("Timezone Converter");
    expect(html).not.toContain("Widget Render Error");
  });

  test("In-tree tool manifest tool.toml exists and conforms to spec", () => {
    const toolTomlPath = resolve(__dirname, "../../../../tools/time-converter/tool.toml");
    const tomlContent = readFileSync(toolTomlPath, "utf-8");

    expect(tomlContent).toContain('id = "time-converter"');
    expect(tomlContent).toContain('name = "Timezone Converter"');
    expect(tomlContent).toContain('widget_id = "core.time-converter"');
    expect(tomlContent).toContain("col_span = 3");
    expect(tomlContent).toContain("row_span = 2");
  });

  test("AvailableToolsTab renders live usable components and search filter", () => {
    const html = renderToString(<AvailableToolsTab searchQuery="" onAddToCustomTool={() => {}} />);

    expect(html).toContain("Timezone Converter");
    expect(html).toContain("SQL Query Runner");
    expect(html).toContain("HTTP REST Requester");
    expect(html).toContain("Telemetry Sparkline");
    expect(html).toContain("Live Component");
    expect(html).toContain("All Tools");
    expect(html).toContain("Utilities");
    expect(html).toContain("Database");
  });

  test("AvailableToolsTab filters down when search query matches time", () => {
    const html = renderToString(
      <AvailableToolsTab searchQuery="timezone" onAddToCustomTool={() => {}} />,
    );

    expect(html).toContain("Timezone Converter");
    expect(html).not.toContain("SQL Query Runner");
    expect(html).not.toContain("HTTP REST Requester");
  });

  test("AvailableToolsTab displays empty state when query matches nothing", () => {
    const html = renderToString(
      <AvailableToolsTab searchQuery="nonexistent_tool_xyz_123" onAddToCustomTool={() => {}} />,
    );

    expect(html).toContain("No matching tools found");
  });
});
