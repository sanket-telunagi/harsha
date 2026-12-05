import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { ToolManifest } from "../../src/features/tools/api";
import { CurrentToolProvider } from "../../src/features/tools/engine/current-tool";
import { buildSandboxDocument, MicroSandbox } from "../../src/features/tools/engine/micro-sandbox";
import { ToolStateProvider } from "../../src/features/tools/engine/state";
import {
  capabilitiesFromManifest,
  PackageConsentModal,
} from "../../src/features/tools/gallery/package-consent-modal";
import { toManifest } from "../../src/features/tools/gallery/tools-page";
import { getWidgetCatalogItem } from "../../src/features/tools/registry";
import {
  ActionButtonWidget,
  boundParameters,
  toLines,
  toRows,
} from "../../src/features/tools/widgets/connectors";

const MANIFEST: ToolManifest = {
  id: "k8s-probe",
  version: "1.0.0",
  name: "K8s Probe",
  description: "Pods",
  variables: { token: { type: "secret" }, namespace: { type: "string" } },
  backendScript: {
    runtime: "python",
    code: "async def list_pods(ctx):\n    pass\n\ndef _helper():\n    pass\n\nasync def tail_logs(ctx):\n    pass\n",
    scopes: ["api.client"],
    actions: [
      { name: "list_pods", description: "List pods", mcp: true },
      { name: "tail_logs", description: "Tail logs", mcp: false },
    ],
  },
} as ToolManifest;

describe("connector helpers", () => {
  test("toRows finds the array in a result object or a path", () => {
    expect(toRows([{ a: 1 }, 2])).toEqual([{ a: 1 }, { value: 2 }]);
    expect(toRows({ namespace: "x", pods: [{ name: "p" }] })).toEqual([{ name: "p" }]);
    expect(toRows({ data: { items: [{ id: 1 }] } }, "data.items")).toEqual([{ id: 1 }]);
    expect(toRows(null)).toEqual([]);
  });

  test("toLines reads strings, arrays and lines/logs keys", () => {
    expect(toLines("a\nb")).toEqual(["a", "b"]);
    expect(toLines({ pod: "p", lines: ["x", "y"] })).toEqual(["x", "y"]);
    expect(toLines(undefined)).toEqual([]);
  });

  test("boundParameters merges the parameters object with parameters.<name> bindings", () => {
    expect(
      boundParameters({ parameters: { a: 1 }, "parameters.pod": "web-1", other: true }),
    ).toEqual({ a: 1, pod: "web-1" });
  });

  test("connector widgets are registered in the catalog", () => {
    for (const id of [
      "core.connector.action-button",
      "core.connector.data-table",
      "core.connector.stream-view",
      "core.connector.html-sandbox",
    ]) {
      expect(getWidgetCatalogItem(id)?.category).toBe("connector");
    }
  });

  test("ActionButtonWidget asks to save first outside a saved tool, and renders its form inside", () => {
    const node = {
      id: "btn",
      type: "widget" as const,
      widgetId: "core.connector.action-button",
      config: { action: "tail_logs" },
    };
    const unsaved = renderToString(
      <ToolStateProvider>
        <ActionButtonWidget node={node} />
      </ToolStateProvider>,
    );
    expect(unsaved).toContain("Save the tool");

    const saved = renderToString(
      <ToolStateProvider>
        <CurrentToolProvider
          tool={{
            toolId: "t1",
            actions: ["tail_logs"],
            actionSpecs: [
              {
                name: "tail_logs",
                title: "Tail",
                description: "Tail a pod",
                inputSchema: { type: "object", properties: { pod: { type: "string" } } },
              } as any,
            ],
          }}
        >
          <ActionButtonWidget node={node} />
        </CurrentToolProvider>
      </ToolStateProvider>,
    );
    expect(saved).toContain('data-testid="action-button-btn"');
    expect(saved).toContain("Tail a pod");
    expect(saved).toContain("pod");
  });
});

describe("micro-sandbox", () => {
  test("the frame document locks down network access and injects the bridge", () => {
    const doc = buildSandboxDocument("<p id='x'>hi</p>");
    expect(doc).toContain("Content-Security-Policy");
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain("tester:execute");
    expect(doc).toContain("<p id='x'>hi</p>");
  });

  test("the iframe only gets allow-scripts", () => {
    const html = renderToString(
      <MicroSandbox html="<b>x</b>" toolId="t1" allowedActions={["run"]} testId="sb" />,
    );
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain("allow-same-origin");
  });
});

describe("package consent", () => {
  test("capabilitiesFromManifest lists actions, MCP exposure and secrets", () => {
    const caps = capabilitiesFromManifest(MANIFEST);
    expect(caps.actions).toEqual(["list_pods", "tail_logs"]);
    expect(caps.mcpActions).toEqual(["list_pods"]);
    expect(caps.secrets).toEqual(["token"]);
    expect(caps.scopes).toEqual(["api.client"]);
  });

  test("the consent modal shows scopes and MCP actions before install", () => {
    const html = renderToString(
      <PackageConsentModal
        capabilities={capabilitiesFromManifest(MANIFEST)}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(html).toContain('data-testid="package-consent-modal"');
    expect(html).toContain("api.client");
    expect(html).toContain("auth.me");
    expect(html).toContain('data-testid="consent-mcp"');
    expect(html).toContain("list_pods");
  });

  test("toManifest upgrades an older export and keeps known keys only", () => {
    const manifest = toManifest({
      name: "My Old Tool!",
      grid_col_span: 3,
      visibility: "team",
      backend_script: { code: "def run():\n    pass\n" },
    });
    expect(manifest.id).toBe("my-old-tool");
    expect(manifest.version).toBe("1.0.0");
    expect(manifest.gridColSpan).toBe(3);
    expect((manifest as any).visibility).toBeUndefined();
    expect(manifest.backendScript?.code).toContain("def run");
    expect(() => toManifest({})).toThrow();
  });
});
