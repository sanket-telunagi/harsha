import type * as monacoNs from "monaco-editor";
import { useFontSettings } from "../../../lib/font-settings";
import "@/features/databases/monaco-setup";
import Editor, { type OnMount } from "@monaco-editor/react";
import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { useDarkMode } from "../../api-studio/use-dark-mode";
import { type SequenceSpec, sequencesApi } from "../../tables/sequences-api";
import { type ServerTableSpec, tablesApi } from "../../tables/tables-api";
import { variableTokens } from "../model";
import {
  type ResolvedVariable,
  useVariableList,
  useVariableResolver,
  type VariableResolver,
} from "./variables";

type MonacoEditor = Parameters<OnMount>[0];
type Monaco = Parameters<OnMount>[1];

const HOVER_CHARS = 1000;
const MIN_GUTTER_CHARS = 4;
const ON_CHANGE_DEBOUNCE_MS = 120;
const DECORATION_DEBOUNCE_MS = 80;

export function gutterMinCharsForLineCount(lineCount: number): number {
  const lines = Math.max(1, lineCount);
  // Reserve 1 extra char to the left of the widest line number so 3+ digit numbers
  // keep comfortable left breathing room as the file grows.
  return Math.max(MIN_GUTTER_CHARS, String(lines).length + 1);
}
const RESOURCE_CACHE_TTL_MS = 15_000;

let cachedSequences: SequenceSpec[] = [];
let cachedTables: ServerTableSpec[] = [];
let cacheFetchedAt = 0;
let inflightRefresh: Promise<void> | null = null;

/** Fetch only the sequences and tables accessible to the authenticated user (RBAC-filtered on server). */
function refreshAccessibleResources(): Promise<void> {
  const now = Date.now();
  if (now - cacheFetchedAt < RESOURCE_CACHE_TTL_MS) return Promise.resolve();
  if (inflightRefresh) return inflightRefresh;
  inflightRefresh = Promise.allSettled([
    sequencesApi.list(),
    tablesApi.list({ includeRows: false }),
  ])
    .then(([seqRes, tblRes]) => {
      if (seqRes.status === "fulfilled") cachedSequences = seqRes.value;
      if (tblRes.status === "fulfilled") cachedTables = tblRes.value;
      cacheFetchedAt = Date.now();
    })
    .finally(() => {
      inflightRefresh = null;
    });
  return inflightRefresh;
}

const escapeMarkdown = (text: string) => text.replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, "\\$&");

function fence(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}\n${text}\n${ticks}`;
}

/** Highlights `{{name}}` in the editor and shows the resolved value on hover. */
function attachVariables(
  editor: MonacoEditor,
  monaco: Monaco,
  resolver: { current: VariableResolver | null },
  varList: { current: ResolvedVariable[] },
) {
  const decorations = editor.createDecorationsCollection();
  let refreshTimer: number | null = null;
  const runRefresh = () => {
    refreshTimer = null;
    const model = editor.getModel();
    const resolve = resolver.current;
    if (!model || !resolve) return decorations.clear();
    const text = model.getValue();
    if (text.length > 512 * 1024 || !text.includes("{{")) return decorations.clear();
    decorations.set(
      variableTokens(text).flatMap((token) => {
        if (token.kind !== "variable") return [];
        const start = model.getPositionAt(token.start);
        const end = model.getPositionAt(token.end);
        const resolved = resolve(token.name);
        const missing = resolved.value === null;
        const dynamic = resolved.source === "dynamic";
        return [
          {
            range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column),
            options: {
              inlineClassName: missing
                ? "api-var-missing"
                : dynamic
                  ? "api-var-dynamic"
                  : "api-var-set",
            },
          },
        ];
      }),
    );
  };
  const scheduleRefresh = () => {
    if (!resolver.current) return;
    if (refreshTimer !== null) window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(runRefresh, DECORATION_DEBOUNCE_MS);
  };
  const hover = monaco.languages.registerHoverProvider("*", {
    provideHover: (model: monacoNs.editor.ITextModel, position: monacoNs.Position) => {
      const resolve = resolver.current;
      if (!resolve || model !== editor.getModel()) return null;
      const offset = model.getOffsetAt(position);
      const line = model.getLineContent(position.lineNumber);
      const lineStart = model.getOffsetAt({ lineNumber: position.lineNumber, column: 1 });
      const token = variableTokens(line).find(
        (t) => t.kind === "variable" && offset >= lineStart + t.start && offset < lineStart + t.end,
      );
      if (!token || token.kind !== "variable") return null;
      const v = resolve(token.name);
      const value =
        v.value === null
          ? null
          : v.secret
            ? "•".repeat(Math.min(v.value.length || 8, 24))
            : v.value;
      return {
        range: new monaco.Range(
          position.lineNumber,
          token.start + 1,
          position.lineNumber,
          token.end + 1,
        ),
        contents: [
          {
            value: `**${escapeMarkdown(token.name)}** · ${value === null ? "Not set" : escapeMarkdown(v.sourceLabel)}`,
          },
          {
            value:
              value === null
                ? "Not defined in the active environment, the collection, or this session."
                : fence(value.length > HOVER_CHARS ? `${value.slice(0, HOVER_CHARS)}…` : value),
          },
        ],
      };
    },
  });
  const change = editor.onDidChangeModelContent(scheduleRefresh);
  const completion = monaco.languages.registerCompletionItemProvider("*", {
    triggerCharacters: ["{"],
    provideCompletionItems(model: monacoNs.editor.ITextModel, position: monacoNs.Position) {
      if (model !== editor.getModel() || !resolver.current) return { suggestions: [] };
      const lineBefore = model.getValueInRange({
        startLineNumber: position.lineNumber,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      });
      const openIdx = lineBefore.lastIndexOf("{{");
      if (openIdx === -1) return { suggestions: [] };
      const after = lineBefore.slice(openIdx + 2);
      if (after.includes("}}")) return { suggestions: [] };
      const range = new monaco.Range(
        position.lineNumber,
        openIdx + 1,
        position.lineNumber,
        position.column,
      );
      return {
        suggestions: [
          ...varList.current.map((v) => ({
            label: v.name,
            kind: monaco.languages.CompletionItemKind.Variable,
            detail: v.sourceLabel,
            documentation: v.secret ? "Secret value" : (v.value ?? ""),
            insertText: `{{${v.name}}}`,
            range,
          })),
          ...cachedSequences.map((seq) => ({
            label: `$seq(${seq.name})`,
            kind: monaco.languages.CompletionItemKind.Function,
            detail: `Sequence · ${seq.remaining} remaining`,
            documentation: `Current: ${seq.current_value} | Format: ${seq.format_template || "{value}"}`,
            insertText: `{{$seq(${seq.name})}}`,
            range,
          })),
        ],
      };
    },
  });
  const scriptCompletion = monaco.languages.registerCompletionItemProvider("javascript", {
    triggerCharacters: ['"', "'"],
    provideCompletionItems(model: monacoNs.editor.ITextModel, position: monacoNs.Position) {
      if (model !== editor.getModel()) return { suggestions: [] };
      const lineBefore = model.getValueInRange({
        startLineNumber: position.lineNumber,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      });
      const seqMatch = /(?:pm|pw|tester|insomnia)\.seq\.next\(\s*(["'])([^"']*)$/.exec(lineBefore);
      if (seqMatch) {
        const range = new monaco.Range(
          position.lineNumber,
          position.column - seqMatch[2]!.length,
          position.lineNumber,
          position.column,
        );
        return {
          suggestions: cachedSequences.map((seq) => ({
            label: seq.name,
            kind: monaco.languages.CompletionItemKind.Constant,
            detail: `Sequence · ${seq.remaining} remaining`,
            documentation: `Current: ${seq.current_value} | Format: ${seq.format_template || "{value}"}`,
            insertText: seq.name,
            range,
          })),
        };
      }
      const tblMatch =
        /(?:pm|pw|tester|insomnia)\.tables\.(?:save|upsert)\(\s*(["'])([^"']*)$/.exec(lineBefore);
      if (tblMatch) {
        const range = new monaco.Range(
          position.lineNumber,
          position.column - tblMatch[2]!.length,
          position.lineNumber,
          position.column,
        );
        return {
          suggestions: cachedTables.map((tbl) => ({
            label: tbl.name,
            kind: monaco.languages.CompletionItemKind.Struct,
            detail: `Table · ${tbl.rows.length} rows`,
            documentation:
              tbl.description || `Columns: ${tbl.columns.map((c) => c.name).join(", ")}`,
            insertText: tbl.name,
            range,
          })),
        };
      }
      return { suggestions: [] };
    },
  });
const SCRIPT_API_COMPLETIONS: Record<
  string,
  {
    label: string;
    insertText: string;
    detail: string;
    documentation: string;
    kind: "method" | "property" | "snippet";
  }[]
> = {
  pm: [
    { label: "environment", insertText: "environment", detail: "Environment variables", documentation: "Get, set, unset, or clear environment variables.", kind: "property" },
    { label: "variables", insertText: "variables", detail: "Scoped variables", documentation: "Read or update variables across scopes.", kind: "property" },
    { label: "globals", insertText: "globals", detail: "Global variables", documentation: "Get, set, unset, or clear global variables.", kind: "property" },
    { label: "collectionVariables", insertText: "collectionVariables", detail: "Collection variables", documentation: "Get, set, unset, or clear collection variables.", kind: "property" },
    { label: "request", insertText: "request", detail: "Current request", documentation: "Inspect or mutate URL, headers, method, and body.", kind: "property" },
    { label: "response", insertText: "response", detail: "Current response", documentation: "Inspect status, headers, time, text, and JSON body.", kind: "property" },
    { label: "test", insertText: 'test("${1:name}", () => {\n  ${0}\n});', detail: "test(name, fn)", documentation: "Define a test assertion block.", kind: "snippet" },
    { label: "expect", insertText: "expect(${1:value})", detail: "expect(value)", documentation: "Create an assertion expectation.", kind: "snippet" },
    { label: "sendRequest", insertText: "sendRequest(${1:url})", detail: "sendRequest(req)", documentation: "Send an auxiliary HTTP request from a script.", kind: "snippet" },
    { label: "execution", insertText: "execution", detail: "Execution control", documentation: "Control request flow (e.g. skipRequest).", kind: "property" },
    { label: "tables", insertText: "tables", detail: "Data tables", documentation: "Save or upsert records into workspace tables.", kind: "property" },
    { label: "seq", insertText: "seq", detail: "Sequences", documentation: "Fetch the next value from a sequence.", kind: "property" },
  ],
  "pm.environment": [
    { label: "get", insertText: 'get("${1:key}")', detail: "get(key): string", documentation: "Get an environment variable value.", kind: "snippet" },
    { label: "set", insertText: 'set("${1:key}", ${2:value})', detail: "set(key, value)", documentation: "Set an environment variable value.", kind: "snippet" },
    { label: "unset", insertText: 'unset("${1:key}")', detail: "unset(key)", documentation: "Remove an environment variable.", kind: "snippet" },
    { label: "has", insertText: 'has("${1:key}")', detail: "has(key): boolean", documentation: "Check if an environment variable exists.", kind: "snippet" },
    { label: "clear", insertText: "clear()", detail: "clear()", documentation: "Clear all environment variables.", kind: "method" },
    { label: "toObject", insertText: "toObject()", detail: "toObject(): Record<string, string>", documentation: "Return all environment variables as an object.", kind: "method" },
  ],
  "pm.variables": [
    { label: "get", insertText: 'get("${1:key}")', detail: "get(key): string", documentation: "Get a variable value from active scopes.", kind: "snippet" },
    { label: "set", insertText: 'set("${1:key}", ${2:value})', detail: "set(key, value)", documentation: "Set a local variable value.", kind: "snippet" },
    { label: "unset", insertText: 'unset("${1:key}")', detail: "unset(key)", documentation: "Remove a local variable.", kind: "snippet" },
    { label: "has", insertText: 'has("${1:key}")', detail: "has(key): boolean", documentation: "Check if a variable exists.", kind: "snippet" },
    { label: "replaceIn", insertText: 'replaceIn("${1:{{var}}}")', detail: "replaceIn(template): string", documentation: "Resolve {{variable}} templates in a string.", kind: "snippet" },
    { label: "toObject", insertText: "toObject()", detail: "toObject(): Record<string, string>", documentation: "Return merged variables as an object.", kind: "method" },
  ],
  "pm.globals": [
    { label: "get", insertText: 'get("${1:key}")', detail: "get(key): string", documentation: "Get a global variable value.", kind: "snippet" },
    { label: "set", insertText: 'set("${1:key}", ${2:value})', detail: "set(key, value)", documentation: "Set a global variable value.", kind: "snippet" },
    { label: "unset", insertText: 'unset("${1:key}")', detail: "unset(key)", documentation: "Remove a global variable.", kind: "snippet" },
    { label: "has", insertText: 'has("${1:key}")', detail: "has(key): boolean", documentation: "Check if a global variable exists.", kind: "snippet" },
    { label: "clear", insertText: "clear()", detail: "clear()", documentation: "Clear all global variables.", kind: "method" },
  ],
  "pm.collectionVariables": [
    { label: "get", insertText: 'get("${1:key}")', detail: "get(key): string", documentation: "Get a collection variable value.", kind: "snippet" },
    { label: "set", insertText: 'set("${1:key}", ${2:value})', detail: "set(key, value)", documentation: "Set a collection variable value.", kind: "snippet" },
    { label: "unset", insertText: 'unset("${1:key}")', detail: "unset(key)", documentation: "Remove a collection variable.", kind: "snippet" },
    { label: "has", insertText: 'has("${1:key}")', detail: "has(key): boolean", documentation: "Check if a collection variable exists.", kind: "snippet" },
  ],
  "pm.request": [
    { label: "url", insertText: "url", detail: "Request URL", documentation: "URL object or string for the outgoing request.", kind: "property" },
    { label: "method", insertText: "method", detail: "HTTP method", documentation: "HTTP method (GET, POST, PUT, etc.).", kind: "property" },
    { label: "headers", insertText: "headers", detail: "Request headers", documentation: "Header list with add/upsert/remove/get.", kind: "property" },
    { label: "body", insertText: "body", detail: "Request body", documentation: "Request body with update().", kind: "property" },
  ],
  "pm.request.headers": [
    { label: "add", insertText: 'add({ key: "${1:name}", value: "${2:value}" })', detail: "add({ key, value })", documentation: "Add a request header.", kind: "snippet" },
    { label: "upsert", insertText: 'upsert({ key: "${1:name}", value: "${2:value}" })', detail: "upsert({ key, value })", documentation: "Insert or update a request header.", kind: "snippet" },
    { label: "remove", insertText: 'remove("${1:name}")', detail: "remove(key)", documentation: "Remove a request header by name.", kind: "snippet" },
    { label: "get", insertText: 'get("${1:name}")', detail: "get(key): string", documentation: "Get a request header value.", kind: "snippet" },
    { label: "has", insertText: 'has("${1:name}")', detail: "has(key): boolean", documentation: "Check if a request header exists.", kind: "snippet" },
  ],
  "pm.request.body": [
    { label: "update", insertText: 'update({ mode: "raw", raw: ${1:body} })', detail: "update(body)", documentation: "Replace the outgoing request body.", kind: "snippet" },
    { label: "raw", insertText: "raw", detail: "string | Uint8Array", documentation: "Raw request body content.", kind: "property" },
    { label: "mode", insertText: "mode", detail: "string", documentation: "Body mode (e.g. 'raw', 'urlencoded', 'formdata').", kind: "property" },
  ],
  "pm.response": [
    { label: "code", insertText: "code", detail: "number", documentation: "HTTP status code (e.g. 200).", kind: "property" },
    { label: "status", insertText: "status", detail: "string", documentation: "HTTP status text (e.g. 'OK').", kind: "property" },
    { label: "responseTime", insertText: "responseTime", detail: "number", documentation: "Response duration in milliseconds.", kind: "property" },
    { label: "headers", insertText: "headers", detail: "Response headers", documentation: "Response headers object.", kind: "property" },
    { label: "json", insertText: "json()", detail: "json(): any", documentation: "Parse response body as JSON.", kind: "method" },
    { label: "text", insertText: "text()", detail: "text(): string", documentation: "Get response body as text.", kind: "method" },
    { label: "to", insertText: "to", detail: "Assertions", documentation: "Chainable response assertions (e.g. pm.response.to.have.status(200)).", kind: "property" },
  ],
  "pm.execution": [
    { label: "skipRequest", insertText: "skipRequest()", detail: "skipRequest()", documentation: "Skip sending the current request.", kind: "method" },
    { label: "setNextRequest", insertText: 'setNextRequest("${1:requestName}")', detail: "setNextRequest(name)", documentation: "Set the next request to run in the runner.", kind: "snippet" },
  ],
  "pm.tables": [
    { label: "save", insertText: 'save("${1:tableName}", { ${2:key}: ${3:value} })', detail: "save(table, row)", documentation: "Save a row to a workspace table.", kind: "snippet" },
    { label: "upsert", insertText: 'upsert("${1:tableName}", { ${2:key}: ${3:value} })', detail: "upsert(table, row)", documentation: "Upsert a row into a workspace table.", kind: "snippet" },
  ],
  "pm.seq": [
    { label: "next", insertText: 'next("${1:sequenceName}")', detail: "next(name)", documentation: "Fetch the next value from a sequence.", kind: "snippet" },
  ],
  pw: [
    { label: "env", insertText: "env", detail: "Environment variables", documentation: "Get, set, unset, or clear environment variables.", kind: "property" },
    { label: "globals", insertText: "globals", detail: "Global variables", documentation: "Get, set, unset, or clear global variables.", kind: "property" },
    { label: "request", insertText: "request", detail: "Current request", documentation: "Modify outgoing request headers or query params.", kind: "property" },
    { label: "response", insertText: "response", detail: "Current response", documentation: "Inspect response status, headers, and body.", kind: "property" },
    { label: "test", insertText: 'test("${1:name}", () => {\n  ${0}\n});', detail: "test(name, fn)", documentation: "Define a test assertion block.", kind: "snippet" },
    { label: "expect", insertText: "expect(${1:value})", detail: "expect(value)", documentation: "Create an assertion expectation.", kind: "snippet" },
    { label: "tables", insertText: "tables", detail: "Data tables", documentation: "Save or upsert records into workspace tables.", kind: "property" },
    { label: "seq", insertText: "seq", detail: "Sequences", documentation: "Fetch the next value from a sequence.", kind: "property" },
  ],
  "pw.env": [
    { label: "get", insertText: 'get("${1:key}")', detail: "get(key): string", documentation: "Get an environment variable value.", kind: "snippet" },
    { label: "set", insertText: 'set("${1:key}", ${2:value})', detail: "set(key, value)", documentation: "Set an environment variable value.", kind: "snippet" },
    { label: "unset", insertText: 'unset("${1:key}")', detail: "unset(key)", documentation: "Remove an environment variable.", kind: "snippet" },
    { label: "resolve", insertText: 'resolve("${1:{{var}}}")', detail: "resolve(template): string", documentation: "Resolve {{variable}} templates in a string.", kind: "snippet" },
  ],
  "pw.globals": [
    { label: "get", insertText: 'get("${1:key}")', detail: "get(key): string", documentation: "Get a global variable value.", kind: "snippet" },
    { label: "set", insertText: 'set("${1:key}", ${2:value})', detail: "set(key, value)", documentation: "Set a global variable value.", kind: "snippet" },
    { label: "unset", insertText: 'unset("${1:key}")', detail: "unset(key)", documentation: "Remove a global variable.", kind: "snippet" },
  ],
  "pw.request": [
    { label: "headers", insertText: "headers", detail: "Request headers", documentation: "Add, upsert, or remove request headers.", kind: "property" },
    { label: "params", insertText: "params", detail: "Query parameters", documentation: "Add or remove query parameters.", kind: "property" },
  ],
  "pw.request.headers": [
    { label: "add", insertText: 'add({ key: "${1:name}", value: "${2:value}" })', detail: "add({ key, value })", documentation: "Add a request header.", kind: "snippet" },
    { label: "upsert", insertText: 'upsert({ key: "${1:name}", value: "${2:value}" })', detail: "upsert({ key, value })", documentation: "Insert or update a request header.", kind: "snippet" },
    { label: "remove", insertText: 'remove("${1:name}")', detail: "remove(key)", documentation: "Remove a request header.", kind: "snippet" },
  ],
  "pw.request.params": [
    { label: "add", insertText: 'add({ key: "${1:name}", value: "${2:value}" })', detail: "add({ key, value })", documentation: "Add a query parameter.", kind: "snippet" },
    { label: "remove", insertText: 'remove("${1:name}")', detail: "remove(key)", documentation: "Remove a query parameter.", kind: "snippet" },
  ],
  "pw.response": [
    { label: "status", insertText: "status", detail: "number", documentation: "HTTP status code (e.g. 200).", kind: "property" },
    { label: "headers", insertText: "headers", detail: "Record<string, string>", documentation: "Response headers map.", kind: "property" },
    { label: "body", insertText: "body", detail: "any", documentation: "Parsed response body.", kind: "property" },
  ],
  "pw.tables": [
    { label: "save", insertText: 'save("${1:tableName}", { ${2:key}: ${3:value} })', detail: "save(table, row)", documentation: "Save a row to a workspace table.", kind: "snippet" },
    { label: "upsert", insertText: 'upsert("${1:tableName}", { ${2:key}: ${3:value} })', detail: "upsert(table, row)", documentation: "Upsert a row into a workspace table.", kind: "snippet" },
  ],
  "pw.seq": [
    { label: "next", insertText: 'next("${1:sequenceName}")', detail: "next(name)", documentation: "Fetch the next value from a sequence.", kind: "snippet" },
  ],
};

function completionKind(monaco: Monaco, kind: "method" | "property" | "snippet") {
  if (kind === "property") return monaco.languages.CompletionItemKind.Property;
  return monaco.languages.CompletionItemKind.Method;
}

  const scriptApiCompletion = monaco.languages.registerCompletionItemProvider("javascript", {
    triggerCharacters: ["."],
    provideCompletionItems(model: monacoNs.editor.ITextModel, position: monacoNs.Position) {
      if (model !== editor.getModel()) return { suggestions: [] };
      const lineBefore = model.getValueInRange({
        startLineNumber: position.lineNumber,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      });
      const chainMatch = /\b((?:pm|pw)(?:\.[a-zA-Z0-9_]+)*)\.([a-zA-Z0-9_]*)$/.exec(lineBefore);
      if (chainMatch) {
        const prefix = chainMatch[1]!;
        const partial = chainMatch[2]!;
        const entries = SCRIPT_API_COMPLETIONS[prefix];
        if (!entries) return { suggestions: [] };
        const range = new monaco.Range(
          position.lineNumber,
          position.column - partial.length,
          position.lineNumber,
          position.column,
        );
        return {
          suggestions: entries.map((item) => ({
            label: item.label,
            kind: completionKind(monaco, item.kind),
            detail: item.detail,
            documentation: item.documentation,
            insertText: item.insertText,
            insertTextRules:
              item.kind === "snippet"
                ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
                : undefined,
            range,
          })),
        };
      }
      return { suggestions: [] };
    },
  });
  void refreshAccessibleResources();
  runRefresh();
  return {
    refresh: runRefresh,
    dispose: () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      hover.dispose();
      completion.dispose();
      scriptCompletion.dispose();
      scriptApiCompletion.dispose();
      change.dispose();
      decorations.clear();
    },
  };
}

export interface CodeEditorProps {
  value: string;
  language: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  ariaLabel: string;
  wordWrap?: boolean;
  lineNumbers?: boolean;
  /** Optional override for editor font size in px (defaults to user's font settings). */
  fontSize?: number;
  onSend?: () => void;
  onSave?: () => void;
  onReady?: (editor: MonacoEditor) => void;
  /** Highlight and preview `{{variables}}` using the surrounding `VariableProvider`. */
  variables?: boolean;
}

/** Monaco virtualises rendering, so multi-megabyte bodies stay responsive. */
export const CodeEditor = memo(function CodeEditor({
  value,
  language,
  onChange,
  readOnly = false,
  ariaLabel,
  wordWrap = true,
  lineNumbers = true,
  fontSize,
  onSend,
  onSave,
  onReady,
  variables = false,
}: CodeEditorProps) {
  const dark = useDarkMode();
  const { settings: fontSettings, activeMonoFont } = useFontSettings();
  const effectiveFontSize = fontSize ?? fontSettings.editorFontSize;
  const effectiveLineHeight = Math.max(15, Math.round(effectiveFontSize * 1.45));
  const actions = useRef({ onSend, onSave, onReady });
  actions.current = { onSend, onSave, onReady };
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const contextResolver = useVariableResolver();
  const contextVars = useVariableList();
  const resolver = useRef<VariableResolver | null>(null);
  const varList = useRef<ResolvedVariable[]>([]);
  resolver.current = variables ? contextResolver : null;
  varList.current = variables ? contextVars : [];
  const attached = useRef<ReturnType<typeof attachVariables> | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const editorRef = useRef<MonacoEditor | null>(null);
  const lastMinCharsRef = useRef<number>(MIN_GUTTER_CHARS);
  const lastSyncedValueRef = useRef<string>(value);
  const suppressChangeRef = useRef(false);
  const dirtyRef = useRef(false);
  const changeTimerRef = useRef<number | null>(null);

  const syncGutterIfNeeded = useCallback((editor: MonacoEditor) => {
    const model = editor.getModel();
    const nextMinChars = gutterMinCharsForLineCount(model?.getLineCount() ?? 1);
    if (nextMinChars === lastMinCharsRef.current) return;
    lastMinCharsRef.current = nextMinChars;
    editor.updateOptions({ lineNumbersMinChars: nextMinChars });
  }, []);

  const flushPendingChange = useCallback(() => {
    if (changeTimerRef.current !== null) {
      window.clearTimeout(changeTimerRef.current);
      changeTimerRef.current = null;
    }
    if (!dirtyRef.current || !editorRef.current) return;
    dirtyRef.current = false;
    const next = editorRef.current.getValue();
    lastSyncedValueRef.current = next;
    onChangeRef.current?.(next);
  }, []);

  useEffect(() => {
    if (variables) attached.current?.refresh();
  }, [variables, contextVars]);
  useEffect(
    () => () => {
      flushPendingChange();
      attached.current?.dispose();
    },
    [flushPendingChange],
  );

  // Sync external value changes (tab switches, Clear, Insert Snippet, Beautify, new response)
  // without interrupting active typing or pushing the cursor to the end.
  useEffect(() => {
    if (value === lastSyncedValueRef.current) return;
    if (changeTimerRef.current !== null) {
      window.clearTimeout(changeTimerRef.current);
      changeTimerRef.current = null;
    }
    dirtyRef.current = false;
    lastSyncedValueRef.current = value;
    const editor = editorRef.current;
    if (!editor) return;
    const model = editor.getModel();
    if (!model || editor.getValue() === value) return;
    const prevSelections = editor.getSelections();
    suppressChangeRef.current = true;
    try {
      if (readOnlyRef.current) {
        editor.setValue(value);
      } else {
        editor.executeEdits("", [
          {
            range: model.getFullModelRange(),
            text: value,
          },
        ]);
        editor.pushUndoStop();
        if (prevSelections?.length) editor.setSelections(prevSelections);
      }
    } finally {
      suppressChangeRef.current = false;
    }
    syncGutterIfNeeded(editor);
  }, [value, syncGutterIfNeeded]);

  useEffect(() => {
    let cancelled = false;
    const remeasure = () => {
      if (cancelled || !monacoRef.current || !editorRef.current) return;
      monacoRef.current.editor.remeasureFonts();
      editorRef.current.layout();
    };
    remeasure();
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(remeasure);
    }
    return () => {
      cancelled = true;
    };
  }, [activeMonoFont.family, effectiveFontSize, effectiveLineHeight]);

  const editorOptions = useMemo(
    () => ({
      ariaLabel,
      automaticLayout: true,
      minimap: { enabled: false },
      fontFamily: activeMonoFont.family,
      fontSize: effectiveFontSize,
      fontLigatures: fontSettings.ligatures,
      lineHeight: effectiveLineHeight,
      lineNumbers: (lineNumbers ? "on" : "off") as "on" | "off",
      lineNumbersMinChars: lastMinCharsRef.current,
      lineDecorationsWidth: 10,
      glyphMargin: false,
      scrollBeyondLastLine: false,
      wordWrap: (wordWrap ? "on" : "off") as "on" | "off",
      padding: { top: 8, bottom: 8 },
      readOnly,
      domReadOnly: readOnly,
      tabSize: 2,
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      renderLineHighlight: (readOnly ? "none" : "line") as "none" | "line",
      folding: true,
      stickyScroll: { enabled: false },
      fixedOverflowWidgets: true,
      largeFileOptimizations: true,
      scrollbar: {
        verticalScrollbarSize: 6,
        horizontalScrollbarSize: 6,
        vertical: "auto" as const,
        horizontal: "auto" as const,
        verticalHasArrows: false,
        horizontalHasArrows: false,
        useShadows: false,
      },
    }),
    [
      ariaLabel,
      activeMonoFont.family,
      effectiveFontSize,
      fontSettings.ligatures,
      effectiveLineHeight,
      lineNumbers,
      wordWrap,
      readOnly,
    ],
  );

  const handleMount: OnMount = useCallback(
    (editor, monaco) => {
      monacoRef.current = monaco;
      editorRef.current = editor;
      attached.current?.dispose();
      attached.current = attachVariables(editor, monaco, resolver, varList);
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
        flushPendingChange();
        actions.current.onSend?.();
      });
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        flushPendingChange();
        actions.current.onSave?.();
      });
      if (typeof document !== "undefined" && document.fonts?.ready) {
        void document.fonts.ready.then(() => {
          monaco.editor.remeasureFonts();
          editor.layout();
        });
      }
      syncGutterIfNeeded(editor);
      const contentSub = editor.onDidChangeModelContent(() => {
        syncGutterIfNeeded(editor);
        if (suppressChangeRef.current || !onChangeRef.current) return;
        dirtyRef.current = true;
        if (changeTimerRef.current !== null) window.clearTimeout(changeTimerRef.current);
        changeTimerRef.current = window.setTimeout(flushPendingChange, ON_CHANGE_DEBOUNCE_MS);
      });
      const blurSub = editor.onDidBlurEditorWidget(() => flushPendingChange());
      editor.onDidDispose(() => {
        contentSub.dispose();
        blurSub.dispose();
      });
      actions.current.onReady?.(editor);
    },
    [flushPendingChange, syncGutterIfNeeded],
  );

  return (
    <div className="h-full min-h-0 w-full overflow-hidden bg-canvas">
      <Editor
        height="100%"
        width="100%"
        className="h-full min-h-0"
        language={language}
        theme={dark ? "tester-dark" : "tester-light"}
        defaultValue={value}
        onMount={handleMount}
        options={editorOptions}
      />
    </div>
  );
});
