import { describe, expect, it } from "bun:test";
import { applyEvent, type Part } from "../src/features/ai/api";
import {
  coalesceParts,
  plainTextFromParts,
  resolveAssistantRender,
} from "../src/features/ai/message-parts";

describe("assistant message render", () => {
  it("coalesces streamed chunks and falls back to stored content", () => {
    const parts: Part[] = [
      { type: "text", text: "Hel" },
      { type: "text", text: "lo" },
      { type: "reasoning", text: "a" },
      { type: "reasoning", text: "b" },
    ];
    expect(coalesceParts(parts).map((p) => p.text)).toEqual(["Hello", "ab"]);
    expect(plainTextFromParts(parts)).toBe("Hello");
    expect(resolveAssistantRender([], "saved answer", false)).toEqual({
      mode: "markdown",
      text: "saved answer",
    });
    expect(resolveAssistantRender([], "", true).mode).toBe("thinking");
    expect(resolveAssistantRender([], "", false)).toEqual({ mode: "markdown", text: "" });
  });
});

describe("assistant stream reducer", () => {
  it("merges text deltas and updates tool calls in place", () => {
    let parts: Part[] = [];
    parts = applyEvent(parts, { type: "text", delta: "Hel" });
    parts = applyEvent(parts, { type: "text", delta: "lo" });
    parts = applyEvent(parts, {
      type: "tool",
      id: "c1",
      name: "create_database",
      status: "awaiting_approval",
      approvalId: "conv:c1",
    });
    parts = applyEvent(parts, {
      type: "tool",
      id: "c1",
      name: "create_database",
      status: "running",
    });
    parts = applyEvent(parts, {
      type: "tool",
      id: "c1",
      name: "create_database",
      status: "completed",
      result: { id: "db1" },
    });
    parts = applyEvent(parts, {
      type: "ui",
      id: "u1",
      spec: { blocks: [{ type: "code", code: "x" }] },
    });
    parts = applyEvent(parts, { type: "text", delta: "Done" });

    expect(parts.map((p) => p.type)).toEqual(["text", "tool", "ui", "text"]);
    expect(parts[0]).toEqual({ type: "text", text: "Hello" });
    const tool = parts[1];
    expect(tool?.type === "tool" && tool.status).toBe("completed");
    expect(tool?.type === "tool" && tool.approvalId).toBe("conv:c1");
  });

  it("keeps reasoning separate from answer text and records errors", () => {
    let parts: Part[] = [];
    parts = applyEvent(parts, { type: "reasoning", delta: "think" });
    parts = applyEvent(parts, { type: "text", delta: "answer" });
    parts = applyEvent(parts, { type: "error", message: "Stopped." });
    parts = applyEvent(parts, { type: "done" });
    expect(parts).toEqual([
      { type: "reasoning", text: "think" },
      { type: "text", text: "answer" },
      { type: "error", message: "Stopped." },
    ]);
  });
});

describe("model lowest cost detection", () => {
  it("identifies lowest cost models correctly", async () => {
    const { isLowestCostModel } = await import("../src/components/ai-elements/model-selector");
    expect(isLowestCostModel("gpt-4o-mini")).toBe(true);
    expect(isLowestCostModel("gpt-5.1-mini")).toBe(true);
    expect(isLowestCostModel("claude-3-5-haiku-20241022")).toBe(true);
    expect(isLowestCostModel("cursor-small")).toBe(true);
    expect(isLowestCostModel("gemini-2.0-flash")).toBe(true);
    expect(isLowestCostModel("gpt-3.5-turbo")).toBe(true);

    expect(isLowestCostModel("gpt-4o")).toBe(false);
    expect(isLowestCostModel("claude-3-5-sonnet-20241022")).toBe(false);
    expect(isLowestCostModel("claude-opus-4-5")).toBe(false);
    expect(isLowestCostModel("composer-2.5")).toBe(false);
  });
});

describe("markdown table parsing", () => {
  it("correctly parses GFM markdown tables with marked", async () => {
    const { marked } = await import("marked");
    const markdown = `
| Service | Cost | Latency |
| :--- | :---: | ---: |
| GPT-4o-mini | $0.15 | 220ms |
| Claude-Haiku | $0.80 | 180ms |
`;
    const tokens = marked.lexer(markdown.trim());
    expect(tokens.length).toBe(1);
    expect(tokens[0].type).toBe("table");
    const table = tokens[0] as any;
    expect(table.header.map((h: any) => h.text)).toEqual(["Service", "Cost", "Latency"]);
    expect(table.rows.length).toBe(2);
    expect(table.rows[0].map((c: any) => c.text)).toEqual(["GPT-4o-mini", "$0.15", "220ms"]);
    expect(table.rows[1].map((c: any) => c.text)).toEqual(["Claude-Haiku", "$0.80", "180ms"]);
    expect(table.header[0].align).toBe("left");
    expect(table.header[1].align).toBe("center");
    expect(table.header[2].align).toBe("right");
  });
});
