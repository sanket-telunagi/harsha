import { useFontSettings } from "../../../lib/font-settings";
import "@/features/databases/monaco-setup";
import Editor, { type OnMount } from "@monaco-editor/react";
import { memo, useEffect, useRef } from "react";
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
  inflightRefresh = Promise.allSettled([sequencesApi.list(), tablesApi.list()])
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
  const refresh = () => {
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
        const missing = resolve(token.name).value === null;
        return [
          {
            range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column),
            options: { inlineClassName: missing ? "api-var-missing" : "api-var-set" },
          },
        ];
      }),
    );
  };
  const hover = monaco.languages.registerHoverProvider("*", {
    provideHover: (model, position) => {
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
  const change = editor.onDidChangeModelContent(refresh);
  const completion = monaco.languages.registerCompletionItemProvider("*", {
    triggerCharacters: ["{"],
    provideCompletionItems(model, position) {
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
    provideCompletionItems(model, position) {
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
  void refreshAccessibleResources();
  refresh();
  return {
    refresh,
    dispose: () => {
      hover.dispose();
      completion.dispose();
      scriptCompletion.dispose();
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
  const actions = useRef({ onSend, onSave });
  actions.current = { onSend, onSave };
  const contextResolver = useVariableResolver();
  const contextVars = useVariableList();
  const resolver = useRef<VariableResolver | null>(null);
  const varList = useRef<ResolvedVariable[]>([]);
  resolver.current = variables ? contextResolver : null;
  varList.current = variables ? contextVars : [];
  const attached = useRef<ReturnType<typeof attachVariables> | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const editorRef = useRef<MonacoEditor | null>(null);

  useEffect(() => attached.current?.refresh(), [contextResolver, variables]);
  useEffect(() => () => attached.current?.dispose(), []);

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

  const handleMount: OnMount = (editor, monaco) => {
    monacoRef.current = monaco;
    editorRef.current = editor;
    attached.current?.dispose();
    attached.current = attachVariables(editor, monaco, resolver, varList);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () =>
      actions.current.onSend?.(),
    );
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () =>
      actions.current.onSave?.(),
    );
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        monaco.editor.remeasureFonts();
        editor.layout();
      });
    }
    onReady?.(editor);
  };

  return (
    <Editor
      height="100%"
      width="100%"
      className="h-full min-h-0"
      language={language}
      theme={dark ? "tester-dark" : "tester-light"}
      value={value}
      onChange={onChange ? (next) => onChange(next ?? "") : undefined}
      onMount={handleMount}
      options={{
        ariaLabel,
        automaticLayout: true,
        minimap: { enabled: false },
        fontFamily: activeMonoFont.family,
        fontSize: effectiveFontSize,
        fontLigatures: fontSettings.ligatures,
        lineHeight: effectiveLineHeight,
        lineNumbers: lineNumbers ? "on" : "off",
        lineNumbersMinChars: 3,
        lineDecorationsWidth: 8,
        glyphMargin: false,
        scrollBeyondLastLine: false,
        wordWrap: wordWrap ? "on" : "off",
        padding: { top: 8, bottom: 8 },
        readOnly,
        domReadOnly: readOnly,
        tabSize: 2,
        overviewRulerLanes: 0,
        hideCursorInOverviewRuler: true,
        renderLineHighlight: readOnly ? "none" : "line",
        folding: true,
        stickyScroll: { enabled: false },
        largeFileOptimizations: true,
        scrollbar: {
          verticalScrollbarSize: 6,
          horizontalScrollbarSize: 6,
          vertical: "auto",
          horizontal: "auto",
          verticalHasArrows: false,
          horizontalHasArrows: false,
          useShadows: false,
        },
      }}
    />
  );
});
