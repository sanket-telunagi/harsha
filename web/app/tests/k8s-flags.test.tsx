import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { ConfigMapCombobox } from "../src/features/k8s-flags/configmap-combobox";
import { K8sFlagsPopupModal } from "../src/features/k8s-flags/k8s-flags-modal";
import { K8sConfigMapFlagsWidget } from "../src/features/k8s-flags/k8s-flags-workbench";
import {
  computeContextualDiff,
  formatPath,
  parseConfigMapValue,
  parsePathExpression,
  updateValueAtPath,
} from "../src/features/k8s-flags/yaml-engine";
import { AvailableToolsTab } from "../src/features/tools/gallery/available-tools-tab";
import { BUILTIN_WIDGET_CATALOG, DEFAULT_WIDGET_REGISTRY } from "../src/features/tools/registry";

describe("K8s YAML Flag Engine", () => {
  const sampleYaml = `# Feature flags config
features:
  payments:
    enableV2: false # inline comment kept
    maxRetries: 3
routes:
  - name: checkout
    active: true
`;

  test("parses YAML tree with paths, types, comments, and flag detection", () => {
    const parsed = parseConfigMapValue("application.yaml", sampleYaml);
    expect(parsed.format).toBe("yaml");
    expect(parsed.error).toBeNull();
    expect(parsed.leafCount).toBe(4);

    const featuresNode = parsed.nodes.find((n) => n.key === "features");
    expect(featuresNode).toBeDefined();
    const paymentsNode = featuresNode?.children.find((n) => n.key === "payments");
    const enableV2 = paymentsNode?.children.find((n) => n.key === "enableV2");
    expect(enableV2?.path).toBe("features.payments.enableV2");
    expect(enableV2?.kind).toBe("boolean");
    expect(enableV2?.value).toBe(false);
    expect(enableV2?.isFlagLike).toBe(true);
    expect(enableV2?.comment).toContain("inline comment kept");

    const routesNode = parsed.nodes.find((n) => n.key === "routes");
    const firstActive = routesNode?.children[0]?.children.find((n) => n.key === "active");
    expect(firstActive?.path).toBe("routes[0].active");
    expect(firstActive?.value).toBe(true);
  });

  test("updates YAML value at path while preserving comments and produces compact diff", () => {
    const segments = parsePathExpression("features.payments.enableV2");
    expect(formatPath(segments)).toBe("features.payments.enableV2");

    const updated = updateValueAtPath(sampleYaml, segments, true, "yaml");
    expect(updated).toContain("enableV2: true # inline comment kept");
    expect(updated).toContain("# Feature flags config");

    const diff = computeContextualDiff(sampleYaml, updated);
    expect(diff.some((d) => d.type === "removed" && d.text.includes("enableV2: false"))).toBe(true);
    expect(diff.some((d) => d.type === "added" && d.text.includes("enableV2: true"))).toBe(true);
  });

  test("handles JSON and plain scalar ConfigMap keys", () => {
    const jsonParsed = parseConfigMapValue("flags.json", '{"betaMode": false, "timeout": 10}');
    expect(jsonParsed.format).toBe("json");
    expect(jsonParsed.leafCount).toBe(2);
    const updatedJson = updateValueAtPath(
      '{"betaMode": false, "timeout": 10}',
      ["betaMode"],
      true,
      "json",
    );
    expect(JSON.parse(updatedJson).betaMode).toBe(true);

    const scalarParsed = parseConfigMapValue("ENABLE_DARK_LAUNCH", "false");
    expect(scalarParsed.format).toBe("scalar");
    expect(scalarParsed.nodes[0]?.isFlagLike).toBe(true);
    expect(updateValueAtPath("false", [], "true", "scalar")).toBe("true");
  });
});

describe("K8s ConfigMap Flag Manager UI & Gallery Integration", () => {
  test("registers core.k8s-configmap-flags in widget catalog and registry", () => {
    const item = BUILTIN_WIDGET_CATALOG.find((w) => w.widgetId === "core.k8s-configmap-flags");
    expect(item).toBeDefined();
    expect(DEFAULT_WIDGET_REGISTRY["core.k8s-configmap-flags"]).toBeDefined();
  });

  test("renders K8sConfigMapFlagsWidget across small, large, and expanded densities", () => {
    const smallHtml = renderToString(
      <K8sConfigMapFlagsWidget id="k8s_small" density="small" onOpenPopup={() => {}} />,
    );
    expect(smallHtml).toContain('data-testid="widget-k8s_small-small"');
    expect(smallHtml).toContain("Open Popup");

    const largeHtml = renderToString(<K8sConfigMapFlagsWidget id="k8s_large" density="large" />);
    expect(largeHtml).toContain('data-testid="k8s-url-input"');
    expect(largeHtml).toContain('data-testid="k8s-token-input"');
    expect(largeHtml).toContain('data-testid="k8s-token-type-select"');
    expect(largeHtml).toContain('data-testid="k8s-token-type-quick-select"');
    expect(largeHtml).toContain('data-testid="k8s-tunnel-select"');
    expect(largeHtml).toContain('data-testid="k8s-configmap-dropdown-trigger"');
    expect(largeHtml).toContain('data-testid="k8s-yaml-path-selector"');
    expect(largeHtml).toContain('data-testid="k8s-rollout-monitor"');
  });

  test("renders ConfigMapCombobox and K8sFlagsPopupModal", () => {
    const comboHtml = renderToString(
      <ConfigMapCombobox
        items={[
          {
            name: "app-flags",
            namespace: "default",
            resourceVersion: "1",
            keysCount: 2,
            dataKeys: [],
            creationTimestamp: null,
          },
        ]}
        value="app-flags"
        onSelect={() => {}}
      />,
    );
    expect(comboHtml).toContain("app-flags");
    expect(comboHtml).toMatch(/2(?:<!-- -->)? keys/);

    expect(renderToString(<K8sFlagsPopupModal open={false} onClose={() => {}} />)).toBe("");

    const modalHtml = renderToString(<K8sFlagsPopupModal open={true} onClose={() => {}} />);
    expect(modalHtml).toContain('data-testid="k8s-flags-popup-modal"');
    expect(modalHtml).toContain("Kubernetes ConfigMap Flag Manager");
    expect(modalHtml).toContain('data-testid="k8s-popup-maximize-btn"');
    expect(modalHtml).toContain('data-testid="k8s-popup-close-btn"');
  });

  test("preserves gallery view in AvailableToolsTab with k8s-configmap-flags card", () => {
    const html = renderToString(
      <AvailableToolsTab onAddToCustomTool={() => {}} onOpenK8sPopup={() => {}} />,
    );
    expect(html).toContain('data-testid="available-tools-gallery"');
    expect(html).toContain('data-testid="gallery-tool-card-k8s-configmap-flags"');
    expect(html).toContain('data-testid="gallery-tool-card-time-converter"');
  });
});
