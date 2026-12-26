import { describe, expect, test } from "bun:test";
import type { SampleView } from "./api";
import { detectFormat, detectPlannedFormat, isBackendSupportedExtension } from "./engine-registry";
import {
  applyLayoutPreset,
  closeTabInGroup,
  collectLeaves,
  createDefaultLayout,
  dropTabOnGroup,
  openTabInGroup,
  reorderTabInGroup,
  splitGroupWithTab,
} from "./layout-state";
import { computeLineDiff, diffStats } from "./lib/line-diff";
import { analyzeK6Script, extractScriptSymbols, relativePathSuggestions } from "./lib/script-intel";
import { compareSampleSets, downsampleSamples } from "./lib/telemetry";

const makeSample = (at: number, overrides: Partial<SampleView> = {}): SampleView => ({
  at,
  vus: 10,
  requests: 100,
  rps: 10,
  failedRate: 0,
  p50Ms: 20,
  p90Ms: 40,
  p95Ms: 50,
  p99Ms: 90,
  dataReceived: 1000,
  dataSent: 500,
  ...overrides,
});

describe("engine-registry", () => {
  test("detects k6 scenarios, modules, data, and planned formats", () => {
    expect(detectFormat("scenarios/checkout.js", "scenario").runnable).toBe(true);
    expect(detectFormat("lib/auth.js", "module").shortBadge).toBe("MOD");
    expect(detectFormat("data/users.csv", "data").shortBadge).toBe("DATA");
    expect(detectPlannedFormat("plan.jmx")?.id).toBe("jmeter");
    expect(detectPlannedFormat("locustfile.py")?.id).toBe("locust");
    expect(detectPlannedFormat("vuser_init.c")?.id).toBe("loadrunner");
    expect(isBackendSupportedExtension("test.js")).toBe(true);
    expect(isBackendSupportedExtension("test.jmx")).toBe(false);
  });
});

describe("layout-state tree operations", () => {
  test("opens, splits, drops, reorders, and collapses empty leaves cleanly", () => {
    const base = createDefaultLayout();
    const opened = openTabInGroup(base.editorTree, "grp-main", "f1");
    expect(collectLeaves(opened.tree)[0]?.tabIds).toEqual(["f1"]);

    const opened2 = openTabInGroup(opened.tree, opened.focusedGroupId, "f2");
    const reordered = reorderTabInGroup(opened2.tree, opened2.focusedGroupId, "f2", "f1");
    expect(collectLeaves(reordered)[0]?.tabIds).toEqual(["f2", "f1"]);

    const split = splitGroupWithTab(reordered, opened2.focusedGroupId, "horizontal", "f3");
    expect(collectLeaves(split.tree).length).toBe(2);

    const dropped = dropTabOnGroup(
      split.tree,
      opened2.focusedGroupId,
      "f3",
      "top",
      split.focusedGroupId,
    );
    expect(dropped.tree.type).toBe("split");
    if (dropped.tree.type === "split") {
      expect(dropped.tree.direction).toBe("vertical");
    }

    const closed = closeTabInGroup(dropped.tree, dropped.focusedGroupId, "f3");
    expect(collectLeaves(closed).length).toBe(1);
  });

  test("applies layout presets without resetting editor tree", () => {
    const base = createDefaultLayout();
    const focus = applyLayoutPreset(base, "focus");
    expect(focus.sidebarOpen).toBe(false);
    expect(focus.monitorDock).toBe("hidden");
    expect(focus.editorTree).toBe(base.editorTree);
  });
});

describe("telemetry helpers", () => {
  test("downsampling preserves first, last, and spike samples", () => {
    const samples = Array.from({ length: 100 }, (_, i) =>
      makeSample(i * 1000, { p95Ms: i === 42 ? 999 : 20, failedRate: i === 42 ? 0.5 : 0 }),
    );
    const down = downsampleSamples(samples, 20);
    expect(down.length).toBe(20);
    expect(down[0]?.at).toBe(0);
    expect(down[down.length - 1]?.at).toBe(99_000);
    expect(down.some((s) => s.p95Ms === 999)).toBe(true);
  });

  test("compareSampleSets computes delta metrics", () => {
    const base = [makeSample(1000, { rps: 100, p95Ms: 200, failedRate: 0.02 })];
    const curr = [makeSample(2000, { rps: 120, p95Ms: 150, failedRate: 0.01 })];
    const delta = compareSampleSets(base, curr);
    expect(delta?.rps.deltaPct).toBeCloseTo(20, 4);
    expect(delta?.p95Ms.deltaMs).toBe(-50);
    expect(delta?.errorPct.deltaPct).toBeCloseTo(-1, 4);
  });
});

describe("script-intel", () => {
  test("extracts symbols and builds relative paths", () => {
    const src = `
      export function login(user) {}
      function helper() {}
      const BASE = "http://localhost";
    `;
    const syms = extractScriptSymbols(src).map((s) => s.name);
    expect(syms).toContain("login");
    expect(syms).toContain("helper");
    expect(syms).toContain("BASE");

    const paths = relativePathSuggestions("scenarios/api/test.js", [
      { id: "1", path: "scenarios/api/test.js", kind: "scenario", size: 1, updatedAt: 0 },
      { id: "2", path: "data/users.csv", kind: "data", size: 1, updatedAt: 0 },
      { id: "3", path: "lib/auth.js", kind: "module", size: 1, updatedAt: 0 },
    ]);
    expect(paths).toContain("../../data/users.csv");
    expect(paths).toContain("../../lib/auth.js");
  });

  test("flags undefined __ENV vars and missing open() targets", () => {
    const diags = analyzeK6Script(`const x = __ENV.MISSING_VAR; const u = open("./nope.csv");`, {
      currentPath: "scenarios/a.js",
      isScenario: true,
      envKeys: new Set(["BASE_URL"]),
      projectFiles: [],
    });
    expect(diags.some((d) => d.message.includes("MISSING_VAR"))).toBe(true);
    expect(diags.some((d) => d.message.includes("nope.csv"))).toBe(true);
    expect(diags.some((d) => d.severity === "info")).toBe(true);
  });
});

describe("line-diff", () => {
  test("computes added and removed counts accurately", () => {
    const diff = computeLineDiff("a\nb\nc\n", "a\nB\nc\nd\n");
    const stats = diffStats(diff);
    expect(stats.added).toBe(2);
    expect(stats.removed).toBe(1);
  });
});
