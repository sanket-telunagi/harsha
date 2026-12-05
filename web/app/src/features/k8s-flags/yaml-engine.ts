import { isMap, isScalar, isSeq, parseDocument, type Node as YamlAstNode } from "yaml";

export type YamlNodeKind = "object" | "array" | "boolean" | "number" | "string" | "null";
export type ConfigDataFormat = "yaml" | "json" | "scalar";
export type PathSegment = string | number;

export interface YamlTreeNode {
  id: string;
  key: string;
  path: string;
  segments: PathSegment[];
  kind: YamlNodeKind;
  value: unknown;
  preview: string;
  comment?: string;
  isFlagLike: boolean;
  children: YamlTreeNode[];
}

export interface ParsedConfigData {
  format: ConfigDataFormat;
  error: string | null;
  nodes: YamlTreeNode[];
  leafCount: number;
}

export interface DiffLine {
  type: "context" | "removed" | "added";
  lineNoBefore?: number;
  lineNoAfter?: number;
  text: string;
}

const MAX_NODES = 2500;
const MAX_DEPTH = 32;
const FLAG_KEY_RE = /(flag|enable|disable|feature|toggle|active|debug|allow|use|mode)/i;

export function formatPath(segments: PathSegment[]): string {
  let out = "";
  for (const seg of segments) {
    if (typeof seg === "number") {
      out += `[${seg}]`;
    } else if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(seg)) {
      out += out ? `.${seg}` : seg;
    } else {
      const escaped = seg.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      out += `["${escaped}"]`;
    }
  }
  return out;
}

export function parsePathExpression(expr: string): PathSegment[] {
  const trimmed = expr.trim();
  if (!trimmed) return [];
  const segments: PathSegment[] = [];
  let i = 0;
  while (i < trimmed.length) {
    if (trimmed[i] === ".") {
      i += 1;
      continue;
    }
    if (trimmed[i] === "[") {
      const close = trimmed.indexOf("]", i + 1);
      if (close === -1) break;
      const inner = trimmed.slice(i + 1, close).trim();
      if (
        (inner.startsWith('"') && inner.endsWith('"')) ||
        (inner.startsWith("'") && inner.endsWith("'"))
      ) {
        segments.push(inner.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\"));
      } else {
        const idx = Number(inner);
        segments.push(Number.isInteger(idx) && idx >= 0 ? idx : inner);
      }
      i = close + 1;
      continue;
    }
    let end = i;
    while (end < trimmed.length && trimmed[end] !== "." && trimmed[end] !== "[") {
      end += 1;
    }
    const token = trimmed.slice(i, end);
    if (token) segments.push(token);
    i = end;
  }
  return segments;
}

export function classifyScalar(val: unknown): YamlNodeKind {
  if (val === null || val === undefined) return "null";
  if (typeof val === "boolean") return "boolean";
  if (typeof val === "number") return "number";
  return "string";
}

export function isBooleanLikeValue(val: unknown): boolean {
  if (typeof val === "boolean") return true;
  if (typeof val === "string") {
    const low = val.trim().toLowerCase();
    return low === "true" || low === "false" || low === "on" || low === "off";
  }
  return false;
}

export function toBooleanState(val: unknown): boolean | null {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const low = val.trim().toLowerCase();
    if (low === "true" || low === "on" || low === "yes" || low === "1") return true;
    if (low === "false" || low === "off" || low === "no" || low === "0") return false;
  }
  if (typeof val === "number") {
    if (val === 1) return true;
    if (val === 0) return false;
  }
  return null;
}

function isFlagCandidate(key: string, kind: YamlNodeKind, val: unknown): boolean {
  if (kind === "boolean") return true;
  if (kind === "string" && isBooleanLikeValue(val)) return true;
  if (kind !== "object" && kind !== "array" && FLAG_KEY_RE.test(key)) return true;
  return false;
}

function previewScalar(val: unknown): string {
  if (val === null || val === undefined) return "null";
  if (typeof val === "string") {
    return val.length > 72 ? `${val.slice(0, 69)}...` : val;
  }
  return String(val);
}

export function detectDataFormat(keyName: string, rawText: string): ConfigDataFormat {
  const lowerKey = keyName.toLowerCase();
  const trimmed = rawText.trim();
  if (lowerKey.endsWith(".json") || (trimmed.startsWith("{") && trimmed.endsWith("}"))) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") return "json";
    } catch {
      // fall through to YAML / scalar check
    }
  }
  if (
    lowerKey.endsWith(".yaml") ||
    lowerKey.endsWith(".yml") ||
    trimmed.includes("\n") ||
    /^[A-Za-z0-9_.-]+\s*:\s*/.test(trimmed)
  ) {
    try {
      const doc = parseDocument(rawText);
      if (doc.errors.length === 0 && (isMap(doc.contents) || isSeq(doc.contents))) {
        return "yaml";
      }
    } catch {
      // ignore
    }
  }
  return "scalar";
}

export function parseConfigMapValue(keyName: string, rawText: string): ParsedConfigData {
  const format = detectDataFormat(keyName, rawText);
  if (format === "scalar") {
    const trimmed = rawText.trim();
    const boolVal =
      trimmed.toLowerCase() === "true" ? true : trimmed.toLowerCase() === "false" ? false : null;
    const kind: YamlNodeKind =
      boolVal !== null
        ? "boolean"
        : trimmed !== "" && !Number.isNaN(Number(trimmed)) && /^-?\d+(\.\d+)?$/.test(trimmed)
          ? "number"
          : "string";
    const typedVal = kind === "boolean" ? boolVal : kind === "number" ? Number(trimmed) : rawText;
    return {
      format: "scalar",
      error: null,
      leafCount: 1,
      nodes: [
        {
          id: keyName,
          key: keyName,
          path: "",
          segments: [],
          kind,
          value: typedVal,
          preview: previewScalar(rawText),
          isFlagLike: isFlagCandidate(keyName, kind, rawText),
          children: [],
        },
      ],
    };
  }

  let counter = 0;
  let leafCount = 0;

  const walkAst = (
    astNode: YamlAstNode | null | undefined,
    keyLabel: string,
    segments: PathSegment[],
    depth: number,
  ): YamlTreeNode | null => {
    if (!astNode || counter >= MAX_NODES || depth > MAX_DEPTH) return null;
    counter += 1;
    const path = formatPath(segments);
    const comment = astNode.comment ? astNode.comment.trim() : undefined;

    if (isMap(astNode)) {
      const children: YamlTreeNode[] = [];
      for (const pair of astNode.items) {
        if (counter >= MAX_NODES) break;
        const k = isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
        const child = walkAst(
          pair.value as YamlAstNode | null | undefined,
          k,
          [...segments, k],
          depth + 1,
        );
        if (child) children.push(child);
      }
      return {
        id: path || "__root__",
        key: keyLabel,
        path,
        segments,
        kind: "object",
        value: `${children.length} keys`,
        preview: `{ ${children.length} ${children.length === 1 ? "key" : "keys"} }`,
        comment,
        isFlagLike: children.some((c) => c.isFlagLike),
        children,
      };
    }

    if (isSeq(astNode)) {
      const children: YamlTreeNode[] = [];
      astNode.items.forEach((item, idx) => {
        if (counter >= MAX_NODES) return;
        const child = walkAst(
          item as YamlAstNode | null | undefined,
          `[${idx}]`,
          [...segments, idx],
          depth + 1,
        );
        if (child) children.push(child);
      });
      return {
        id: path || "__root__",
        key: keyLabel,
        path,
        segments,
        kind: "array",
        value: `${children.length} items`,
        preview: `[ ${children.length} ${children.length === 1 ? "item" : "items"} ]`,
        comment,
        isFlagLike: children.some((c) => c.isFlagLike),
        children,
      };
    }

    const rawVal = isScalar(astNode) ? astNode.value : astNode;
    const kind = classifyScalar(rawVal);
    leafCount += 1;
    return {
      id: path || keyLabel,
      key: keyLabel,
      path,
      segments,
      kind,
      value: rawVal,
      preview: previewScalar(rawVal),
      comment,
      isFlagLike: isFlagCandidate(keyLabel, kind, rawVal),
      children: [],
    };
  };

  try {
    const doc = parseDocument(rawText);
    if (doc.errors.length > 0) {
      return {
        format,
        error: doc.errors[0]?.message ?? "Invalid YAML syntax",
        nodes: [],
        leafCount: 0,
      };
    }
    const rootNode = walkAst(doc.contents as YamlAstNode | null, keyName, [], 0);
    return {
      format,
      error: null,
      nodes: rootNode ? rootNode.children : [],
      leafCount,
    };
  } catch (err: unknown) {
    return {
      format,
      error: err instanceof Error ? err.message : "Failed to parse configuration",
      nodes: [],
      leafCount: 0,
    };
  }
}

export function findNodeBySegments(
  nodes: YamlTreeNode[],
  segments: PathSegment[],
): YamlTreeNode | null {
  const targetPath = formatPath(segments);
  const stack = [...nodes];
  while (stack.length > 0) {
    const cur = stack.shift()!;
    if (cur.path === targetPath) return cur;
    if (cur.children.length > 0) stack.unshift(...cur.children);
  }
  return null;
}

export function updateValueAtPath(
  rawText: string,
  segments: PathSegment[],
  newValue: unknown,
  format: ConfigDataFormat,
): string {
  if (format === "scalar" || segments.length === 0) {
    return newValue === null || newValue === undefined ? "" : String(newValue);
  }
  if (format === "json") {
    const parsed = JSON.parse(rawText) as Record<string, unknown> | unknown[];
    let cursor: any = parsed;
    for (let i = 0; i < segments.length - 1; i += 1) {
      cursor = cursor[segments[i]!];
    }
    cursor[segments[segments.length - 1]!] = newValue;
    return JSON.stringify(parsed, null, 2);
  }
  const doc = parseDocument(rawText);
  doc.setIn(segments, newValue);
  return doc.toString({ lineWidth: 0 });
}

export function coerceEditedValue(rawInput: string, targetKind: YamlNodeKind): unknown {
  const trimmed = rawInput.trim();
  if (targetKind === "boolean") {
    return trimmed.toLowerCase() === "true" || trimmed === "1";
  }
  if (targetKind === "number") {
    const num = Number(trimmed);
    return Number.isNaN(num) ? rawInput : num;
  }
  if (targetKind === "null") {
    return trimmed === "" || trimmed.toLowerCase() === "null" ? null : rawInput;
  }
  return rawInput;
}

export function computeContextualDiff(beforeText: string, afterText: string): DiffLine[] {
  if (beforeText === afterText) return [];
  const a = beforeText.split(/\r?\n/);
  const b = afterText.split(/\r?\n/);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const out: DiffLine[] = [];
  const ctxStart = Math.max(0, prefix - 2);
  for (let i = ctxStart; i < prefix; i += 1) {
    out.push({ type: "context", lineNoBefore: i + 1, lineNoAfter: i + 1, text: a[i] ?? "" });
  }
  for (let i = prefix; i < a.length - suffix; i += 1) {
    out.push({ type: "removed", lineNoBefore: i + 1, text: a[i] ?? "" });
  }
  for (let i = prefix; i < b.length - suffix; i += 1) {
    out.push({ type: "added", lineNoAfter: i + 1, text: b[i] ?? "" });
  }
  const afterEnd = b.length - suffix;
  const ctxEnd = Math.min(b.length, afterEnd + 2);
  for (let i = afterEnd; i < ctxEnd; i += 1) {
    const beforeLine = a.length - suffix + (i - afterEnd) + 1;
    out.push({ type: "context", lineNoBefore: beforeLine, lineNoAfter: i + 1, text: b[i] ?? "" });
  }
  return out;
}
