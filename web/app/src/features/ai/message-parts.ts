import type { Part } from "./api";

/** Merge adjacent text/reasoning chunks from token streaming. */
export function coalesceParts(parts: Part[]): Part[] {
  const out: Part[] = [];
  for (const part of parts) {
    const prev = out[out.length - 1];
    if (prev && prev.type === "text" && part.type === "text") {
      out[out.length - 1] = { type: "text", text: prev.text + part.text };
      continue;
    }
    if (prev && prev.type === "reasoning" && part.type === "reasoning") {
      out[out.length - 1] = { type: "reasoning", text: prev.text + part.text };
      continue;
    }
    out.push(part);
  }
  return out;
}

export function plainTextFromParts(parts: Part[] | null): string {
  if (!parts?.length) return "";
  return coalesceParts(parts)
    .filter((p): p is Extract<Part, { type: "text" }> => p.type === "text")
    .map((p) => p.text)
    .join("\n\n")
    .trim();
}

export function hasVisibleParts(parts: Part[]): boolean {
  return parts.some((p) => {
    if (p.type === "text" || p.type === "reasoning") return p.text.trim().length > 0;
    return (
      p.type === "tool" ||
      p.type === "ui" ||
      p.type === "openui" ||
      p.type === "error" ||
      p.type === "action"
    );
  });
}

export type AssistantRender =
  | { mode: "parts"; parts: Part[] }
  | { mode: "markdown"; text: string }
  | { mode: "thinking" };

export function resolveAssistantRender(
  parts: Part[] | null,
  content: string,
  live: boolean,
): AssistantRender {
  const coalesced = coalesceParts(parts ?? []);
  if (hasVisibleParts(coalesced)) return { mode: "parts", parts: coalesced };
  if (content.trim()) return { mode: "markdown", text: content };
  if (live) return { mode: "thinking" };
  return { mode: "markdown", text: "" };
}
