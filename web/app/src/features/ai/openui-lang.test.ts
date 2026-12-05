import { describe, expect, it } from "bun:test";
import { parseOpenUILang, resolveOpenUIAst } from "./openui-lang";

describe("OpenUI Lang Parser", () => {
  it("parses flat variable assignments", () => {
    const code = `
      root = Card([header, stats])
      header = CardHeader("Database Health", "US-East")
      stats = Stats([stat1, stat2])
      stat1 = Stat("Active Connections", 142)
      stat2 = Stat("P99 Latency", "12.4ms", "warning")
    `;
    const ast = parseOpenUILang(code);
    expect(ast.declarations.has("root")).toBe(true);
    expect(ast.declarations.has("header")).toBe(true);
    expect(ast.declarations.has("stats")).toBe(true);
    expect(ast.declarations.has("stat1")).toBe(true);
    expect(ast.declarations.has("stat2")).toBe(true);

    const resolved = resolveOpenUIAst(ast);
    expect(resolved).toBeDefined();
    expect(resolved?.component).toBe("Card");
    expect(Array.isArray(resolved?.args[0])).toBe(true);
    expect(resolved?.args[0].length).toBe(2);
    expect(resolved?.args[0][0].component).toBe("CardHeader");
    expect(resolved?.args[0][0].args[0]).toBe("Database Health");
  });

  it("parses actions @ToAssistant and @Navigate", () => {
    const code = `
      root = Actions([btn1, btn2])
      btn1 = ActionButton("Analyze", @ToAssistant("Analyze db-02"))
      btn2 = ActionButton("Open", @Navigate("/databases"))
    `;
    const ast = parseOpenUILang(code);
    const resolved = resolveOpenUIAst(ast);
    expect(resolved?.component).toBe("Actions");
    const btns = resolved?.args[0];
    expect(btns[0].component).toBe("ActionButton");
    expect(btns[0].args[1]).toEqual({
      type: "action",
      name: "ToAssistant",
      payload: "Analyze db-02",
    });
    expect(btns[1].args[1]).toEqual({
      type: "action",
      name: "Navigate",
      payload: "/databases",
    });
  });

  it("handles empty input or malformed lines gracefully", () => {
    const emptyAst = parseOpenUILang("");
    expect(emptyAst.declarations.size).toBe(0);
    expect(resolveOpenUIAst(emptyAst)).toBeNull();

    const partialCode = `
      root = Card([broken
    `;
    const partialAst = parseOpenUILang(partialCode);
    expect(resolveOpenUIAst(partialAst)).toEqual({
      type: "component",
      component: "Card",
      args: [[null]],
      kwargs: {},
    });
  });

  it("handles malformed delimiter tokens without infinite loop", () => {
    const malformedCases = [
      "root = [:]",
      "root = [{}]",
      "root = [)]",
      "root = Card(:)",
      "root = Card(::)",
      "root = Card({})",
    ];
    for (const testCase of malformedCases) {
      const ast = parseOpenUILang(testCase);
      expect(ast).toBeDefined();
    }
  });
});
