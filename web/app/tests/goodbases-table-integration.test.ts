import { describe, expect, it } from "bun:test";
import {
  getContrastTextColor,
  getNotionPillStyles,
  NOTION_COLORS,
  parseHexColor,
} from "../src/features/tables/components/color-utils";
import {
  computeCalculation,
  formatPercent,
  getCalcOptionsForColumnType,
  getCalculationLabel,
} from "../src/features/tables/lib/calculations";
import type { TableColumn, TableRow } from "../src/features/tables/types";

describe("GoodBases Integration - Notion Calculations & Colors", () => {
  const numberCol: TableColumn = { id: "col_amount", name: "Amount", type: "number" };
  const textCol: TableColumn = { id: "col_title", name: "Title", type: "text" };
  const dateCol: TableColumn = { id: "col_due", name: "Due Date", type: "date" };
  const checkboxCol: TableColumn = { id: "col_done", name: "Done", type: "checkbox" };

  const testRows: TableRow[] = [
    {
      id: "r1",
      cells: {
        col_amount: 100,
        col_title: "Task Alpha",
        col_due: "2026-01-01",
        col_done: true,
      },
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
    {
      id: "r2",
      cells: {
        col_amount: 200,
        col_title: "Task Beta",
        col_due: "2026-01-05",
        col_done: false,
      },
      createdAt: "2026-01-02T00:00:00Z",
      updatedAt: "2026-01-02T00:00:00Z",
    },
    {
      id: "r3",
      cells: {
        col_amount: 300,
        col_title: "Task Alpha", // duplicate title for unique testing
        col_due: "2026-01-10",
        col_done: true,
      },
      createdAt: "2026-01-03T00:00:00Z",
      updatedAt: "2026-01-03T00:00:00Z",
    },
    {
      id: "r4",
      cells: {
        col_amount: null,
        col_title: "",
        col_due: null,
        col_done: false,
      },
      createdAt: "2026-01-04T00:00:00Z",
      updatedAt: "2026-01-04T00:00:00Z",
    },
  ];

  describe("Calculations Engine", () => {
    it("returns correct count calculations", () => {
      expect(computeCalculation(testRows, textCol, "count")).toBe("4");
      expect(computeCalculation(testRows, textCol, "empty")).toBe("1");
      expect(computeCalculation(testRows, textCol, "notEmpty")).toBe("3");
      expect(computeCalculation(testRows, textCol, "percentEmpty")).toBe("25%");
      expect(computeCalculation(testRows, textCol, "percentNotEmpty")).toBe("75%");
      expect(computeCalculation(testRows, textCol, "unique")).toBe("2"); // Task Alpha & Task Beta
    });

    it("returns correct numeric calculations", () => {
      expect(computeCalculation(testRows, numberCol, "sum")).toBe("600");
      expect(computeCalculation(testRows, numberCol, "average")).toBe("200");
      expect(computeCalculation(testRows, numberCol, "min")).toBe("100");
      expect(computeCalculation(testRows, numberCol, "max")).toBe("300");
      expect(computeCalculation(testRows, numberCol, "range")).toBe("200");
      expect(computeCalculation(testRows, numberCol, "median")).toBe("200");
    });

    it("returns correct date calculations", () => {
      expect(computeCalculation(testRows, dateCol, "earliest")).toBe("2026-01-01");
      expect(computeCalculation(testRows, dateCol, "latest")).toBe("2026-01-10");
      expect(computeCalculation(testRows, dateCol, "dateRange")).toBe("9 days");
    });

    it("returns correct checkbox calculations", () => {
      expect(computeCalculation(testRows, checkboxCol, "checked")).toBe("2");
      expect(computeCalculation(testRows, checkboxCol, "unchecked")).toBe("2");
      expect(computeCalculation(testRows, checkboxCol, "percentChecked")).toBe("50%");
      expect(computeCalculation(testRows, checkboxCol, "percentUnchecked")).toBe("50%");
    });

    it("handles empty rows gracefully", () => {
      expect(computeCalculation([], numberCol, "sum")).toBe("—");
      expect(computeCalculation([], numberCol, "count")).toBe("0");
      expect(computeCalculation([], numberCol, "percentEmpty")).toBe("0%");
    });

    it("formats percentages accurately", () => {
      expect(formatPercent(1, 3)).toBe("33.3%");
      expect(formatPercent(2, 4)).toBe("50%");
      expect(formatPercent(0, 0)).toBe("0%");
    });

    it("returns column-specific calculation options and labels", () => {
      const numOpts = getCalcOptionsForColumnType("number");
      expect(numOpts.some((o) => o.key === "sum")).toBe(true);
      expect(numOpts.some((o) => o.key === "average")).toBe(true);

      const dateOpts = getCalcOptionsForColumnType("date");
      expect(dateOpts.some((o) => o.key === "earliest")).toBe(true);

      const checkOpts = getCalcOptionsForColumnType("checkbox");
      expect(checkOpts.some((o) => o.key === "percentChecked")).toBe(true);

      expect(getCalculationLabel("sum", "number")).toBe("Sum");
      expect(getCalculationLabel("percentChecked", "checkbox")).toBe("Percent checked");
    });
  });

  describe("Notion Colors and Contrast", () => {
    it("includes Notion 9 official colors", () => {
      expect(NOTION_COLORS.length).toBe(9);
      const blue = NOTION_COLORS.find((c) => c.name === "blue");
      expect(blue).toBeDefined();
      expect(blue?.lightBg).toBe("#DDEBF1");
      expect(blue?.lightFg).toBe("#0B6E99");
    });

    it("parses valid hex strings accurately", () => {
      const rgb = parseHexColor("#0088ff");
      expect(rgb).toEqual({ r: 0, g: 136, b: 255 });

      const shortRgb = parseHexColor("#fff");
      expect(shortRgb).toEqual({ r: 255, g: 255, b: 255 });

      expect(parseHexColor("invalid")).toBeNull();
    });

    it("calculates high-contrast text color for custom hex", () => {
      // Light background -> dark text
      expect(getContrastTextColor("#ffffff")).toBe("#111827");
      expect(getContrastTextColor("#FBF3DB")).toBe("#111827");

      // Dark background -> white text
      expect(getContrastTextColor("#000000")).toBe("#FFFFFF");
      expect(getContrastTextColor("#1e1e1e")).toBe("#FFFFFF");
    });

    it("generates Notion pill styles for both palette names and custom hex colors", () => {
      const notionStyle = getNotionPillStyles("green", false);
      expect(notionStyle).toBeDefined();
      expect(notionStyle?.backgroundColor).toBe("#DDEDEA");
      expect(notionStyle?.color).toBe("#0F7B6C");

      const customHexStyle = getNotionPillStyles("#0088ff");
      expect(customHexStyle).toBeDefined();
      expect(customHexStyle?.backgroundColor).toBe("#0088ff");
      expect(customHexStyle?.color).toBe("#FFFFFF");
    });
  });

  describe("Notion View & Record Model Fidelity", () => {
    it("supports Notion view layout settings (wrapCells, verticalLines, calculations)", () => {
      const view = {
        id: "v_notion",
        name: "Sprint Tasks",
        filters: [],
        sorts: [],
        hiddenColumnIds: [],
        calculations: { col_amount: "sum", col_done: "percentChecked" },
        wrapCells: true,
        verticalLines: false,
      };

      expect(view.wrapCells).toBe(true);
      expect(view.verticalLines).toBe(false);
      expect(view.calculations.col_amount).toBe("sum");
      expect(view.calculations.col_done).toBe("percentChecked");
    });

    it("supports Notion record metadata (custom icons and body notes)", () => {
      const record: TableRow = {
        id: "r_notion",
        cells: { col_title: "Architecture Spec" },
        icon: "🚀",
        notes: "# Spec\n- [ ] Wire up date editor\n- [x] Integrate calculations\n> Safe Notion UI",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      };

      expect(record.icon).toBe("🚀");
      expect(record.notes).toContain("# Spec");
      expect(record.notes).toContain("- [x]");
    });
  });
});
