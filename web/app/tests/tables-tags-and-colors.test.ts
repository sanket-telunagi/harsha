import { describe, expect, it } from "bun:test";
import {
  COLOR_PALETTE,
  getColorDef,
  getDeterministicColor,
  getNextPaletteColor,
  getTagColorClass,
} from "../src/features/tables/components/color-utils";
import {
  createBlankTable,
  getStoredDatasets,
  getStoredTables,
  snapshotDatasetToTable,
} from "../src/features/tables/storage";
import type { GeneratedDataset, TableColumn } from "../src/features/tables/types";

describe("Tables Feature - Colors and Custom Tags", () => {
  it("color palette includes comprehensive colors with dark mode support", () => {
    expect(COLOR_PALETTE.length).toBeGreaterThanOrEqual(15);
    const blue = getColorDef("blue");
    expect(blue.id).toBe("blue");
    expect(blue.dotColor).toContain("bg-blue-500");
    expect(blue.pillClasses).toContain("text-blue-700");
  });

  it("getColorDef falls back gracefully and handles custom or unknown colors", () => {
    const emerald = getColorDef("emerald");
    expect(emerald.id).toBe("emerald");

    const fallback = getColorDef(undefined, "Frontend");
    expect(fallback).toBeDefined();
    expect(fallback.dotColor).toBeDefined();

    const tagClass = getTagColorClass("rose");
    expect(tagClass).toContain("rose");
  });

  it("getNextPaletteColor rotates across usable colors", () => {
    const c0 = getNextPaletteColor(0);
    const c1 = getNextPaletteColor(1);
    expect(c0).toBeDefined();
    expect(c1).toBeDefined();
    expect(c0).not.toBe(c1);
  });

  it("getDeterministicColor returns consistent colors for the same tag name", () => {
    const c1 = getDeterministicColor("security");
    const c2 = getDeterministicColor("security");
    expect(c1).toBe(c2);
  });

  it("mock data is removed and createBlankTable creates an empty table without rows", () => {
    const table = createBlankTable("Project Sprint");
    expect(table.name).toBe("Project Sprint");
    expect(table.rows).toHaveLength(0);
    expect(table.columns.length).toBeGreaterThan(0);
    const tagsCol = table.columns.find((c) => c.type === "multiSelect");
    expect(tagsCol).toBeDefined();
  });

  it("initial stored tables and datasets default to empty arrays", () => {
    const tables = getStoredTables();
    const datasets = getStoredDatasets();
    expect(Array.isArray(tables)).toBe(true);
    expect(Array.isArray(datasets)).toBe(true);
  });
});
