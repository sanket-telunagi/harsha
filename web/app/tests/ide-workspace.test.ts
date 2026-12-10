import { describe, expect, it } from "bun:test";
import {
  analyzeFileMetrics,
  INITIAL_IDE_FILES,
  languageForPath,
  normalizeWorkspacePath,
} from "../src/features/ide/workspace-files";

describe("IDE workspace helpers", () => {
  it("normalizes Windows and leading slashes in workspace paths", () => {
    expect(normalizeWorkspacePath(" /src\\utils//math.ts ")).toBe("src/utils/math.ts");
    expect(normalizeWorkspacePath("///README.md")).toBe("README.md");
  });

  it("maps file extensions to Monaco language IDs", () => {
    expect(languageForPath("src/components/Counter.tsx")).toBe("typescript");
    expect(languageForPath("src/hooks/useTheme.ts")).toBe("typescript");
    expect(languageForPath("script.mjs")).toBe("javascript");
    expect(languageForPath("package.json")).toBe("json");
    expect(languageForPath("README.md")).toBe("markdown");
    expect(languageForPath("query.sql")).toBe("sql");
    expect(languageForPath("notes.txt")).toBe("plaintext");
  });

  it("computes live metrics from file contents", () => {
    const counter = INITIAL_IDE_FILES.find((f) => f.path === "src/components/Counter.tsx");
    expect(counter).toBeDefined();
    if (!counter) return;

    const metrics = analyzeFileMetrics(counter);
    expect(metrics.typeLabel).toBe("React Component");
    expect(metrics.languageLabel).toBe("TypeScript");
    expect(metrics.importsCount).toBe(3);
    expect(metrics.exportsCount).toBe(1);
    expect(metrics.hooksSummary).toContain("useState");
    expect(metrics.hooksSummary).toContain("useCallback");
    expect(metrics.lines).toBeGreaterThan(20);
  });
});
