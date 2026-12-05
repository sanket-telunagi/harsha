import { describe, expect, it } from "bun:test";
import { TESTER_OPENUI_COMPONENTS, testerOpenUILibrary } from "./openui-library";

describe("OpenUI Library Catalog", () => {
  it("defines standard Tester components", () => {
    expect(TESTER_OPENUI_COMPONENTS.Card).toBeDefined();
    expect(TESTER_OPENUI_COMPONENTS.CardHeader).toBeDefined();
    expect(TESTER_OPENUI_COMPONENTS.DataTable).toBeDefined();
    expect(TESTER_OPENUI_COMPONENTS.Stats).toBeDefined();
    expect(TESTER_OPENUI_COMPONENTS.Stat).toBeDefined();
    expect(TESTER_OPENUI_COMPONENTS.Callout).toBeDefined();
    expect(TESTER_OPENUI_COMPONENTS.ActionButton).toBeDefined();
    expect(TESTER_OPENUI_COMPONENTS.Form).toBeDefined();
  });

  it("generates system prompt containing grammar rules and component specs", () => {
    const prompt = testerOpenUILibrary.prompt();
    expect(prompt).toContain("## OpenUI Lang Generative UI Instructions");
    expect(prompt).toContain("root = Card([header, content])");
    expect(prompt).toContain("DataTable");
    expect(prompt).toContain("ActionButton");
    expect(prompt).toContain("@ToAssistant");
    expect(prompt).toContain("@Navigate");
  });
});
