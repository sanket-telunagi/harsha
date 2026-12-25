import { javascript } from "@codemirror/lang-javascript";
import {
  HighlightStyle,
  StreamLanguage,
  syntaxHighlighting,
} from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  lineNumbers,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { memo, useEffect, useRef } from "react";
import { compactEditorFontSize, useFontSettings } from "@/lib/font-settings";
import { cn } from "@/lib/utils";
import { useDarkMode } from "../../api-studio/use-dark-mode";

export type CodeMirrorLanguage = "shell" | "powershell" | "javascript" | "python" | "plaintext";

const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const SHELL_COMMANDS = new Set(["curl", "curl.exe", "http", "https", "printf"]);

/** Lightweight tokenizer for cURL (POSIX + PowerShell) and HTTPie snippets. */
function makeShellStream(isPowerShell: boolean) {
  return StreamLanguage.define({
    startState: () => ({ quote: null as string | null }),
    token(stream, state) {
      if (state.quote) {
        while (!stream.eol()) {
          const ch = stream.next()!;
          if (ch === (isPowerShell ? "`" : "\\") && !stream.eol()) {
            stream.next();
            continue;
          }
          if (ch === state.quote) {
            state.quote = null;
            break;
          }
        }
        return "string";
      }
      if (stream.eatSpace()) return null;

      const ch = stream.peek();
      if (ch === "'" || ch === '"') {
        state.quote = stream.next()!;
        while (!stream.eol()) {
          const c = stream.next()!;
          if (c === (isPowerShell ? "`" : "\\") && !stream.eol()) {
            stream.next();
            continue;
          }
          if (c === state.quote) {
            state.quote = null;
            break;
          }
        }
        return "string";
      }

      if (ch === "#" ) {
        stream.skipToEnd();
        return "comment";
      }

      if ((ch === "\\" || (isPowerShell && ch === "`")) && stream.match(/^[\\`]\s*$/)) {
        return "operator";
      }

      if (ch === "|") {
        stream.next();
        return "operator";
      }

      if (stream.match(/^--?[A-Za-z][A-Za-z0-9-]*/)) {
        return "attributeName";
      }

      if (stream.match(/^[A-Za-z0-9_.-]+/)) {
        const word = stream.current();
        if (SHELL_COMMANDS.has(word)) return "keyword";
        if (HTTP_METHODS.has(word)) return "typeName";
        if (/^\d+$/.test(word)) return "number";
        if (word.startsWith("%")) return "variableName";
        return "variableName";
      }

      stream.next();
      return null;
    },
  });
}

const bashLang = makeShellStream(false);
const psLang = makeShellStream(true);

const PYTHON_KEYWORDS = new Set([
  "import", "from", "as", "def", "class", "return", "if", "elif", "else", "for", "while",
  "in", "and", "or", "not", "with", "try", "except", "finally", "raise", "pass", "lambda",
]);
const PYTHON_ATOMS = new Set(["True", "False", "None"]);

const pythonLang = StreamLanguage.define({
  startState: () => ({ quote: null as string | null }),
  token(stream, state) {
    if (state.quote) {
      while (!stream.eol()) {
        const ch = stream.next()!;
        if (ch === "\\" && !stream.eol()) { stream.next(); continue; }
        if (ch === state.quote) { state.quote = null; break; }
      }
      return "string";
    }
    if (stream.eatSpace()) return null;
    const ch = stream.peek();
    if (ch === "#") { stream.skipToEnd(); return "comment"; }
    if (ch === "'" || ch === '"') {
      state.quote = stream.next()!;
      while (!stream.eol()) {
        const c = stream.next()!;
        if (c === "\\" && !stream.eol()) { stream.next(); continue; }
        if (c === state.quote) { state.quote = null; break; }
      }
      return "string";
    }
    if (stream.match(/^\d+(?:\.\d+)?/)) return "number";
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) {
      const word = stream.current();
      if (PYTHON_KEYWORDS.has(word)) return "keyword";
      if (PYTHON_ATOMS.has(word)) return "bool";
      if (stream.peek() === "(") return "function";
      return "variableName";
    }
    stream.next();
    return null;
  },
});

function languageExtension(lang: CodeMirrorLanguage): Extension {
  switch (lang) {
    case "javascript":
      return javascript();
    case "python":
      return pythonLang;
    case "powershell":
      return psLang;
    case "shell":
      return bashLang;
    default:
      return [];
  }
}

const lightHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword], color: "#9b2226", fontWeight: "600" },
  { tag: [t.typeName, t.className], color: "#1d5b9c", fontWeight: "600" },
  { tag: [t.attributeName, t.propertyName], color: "#1d5b9c" },
  { tag: [t.string, t.special(t.string)], color: "#1f7a6c" },
  { tag: [t.number, t.bool, t.atom], color: "#b44c18" },
  { tag: [t.variableName, t.definition(t.variableName)], color: "#0f172a" },
  { tag: t.function(t.variableName), color: "#5f7a0e" },
  { tag: t.comment, color: "#64748b", fontStyle: "italic" },
  { tag: [t.operator, t.punctuation], color: "#475569" },
  { tag: t.null, color: "#8b2c6b", fontStyle: "italic" },
]);

const darkHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword], color: "#f472b6", fontWeight: "600" },
  { tag: [t.typeName, t.className], color: "#60a5fa", fontWeight: "600" },
  { tag: [t.attributeName, t.propertyName], color: "#93c5fd" },
  { tag: [t.string, t.special(t.string)], color: "#34d399" },
  { tag: [t.number, t.bool, t.atom], color: "#fbbf24" },
  { tag: [t.variableName, t.definition(t.variableName)], color: "#e2e8f0" },
  { tag: t.function(t.variableName), color: "#a78bfa" },
  { tag: t.comment, color: "#64748b", fontStyle: "italic" },
  { tag: [t.operator, t.punctuation], color: "#94a3b8" },
  { tag: t.null, color: "#c084fc", fontStyle: "italic" },
]);

function buildTheme(dark: boolean, fontFamily: string, fontSize: number): Extension {
  return EditorView.theme(
    {
      "&": {
        height: "100%",
        width: "100%",
        fontSize: `${fontSize}px`,
        backgroundColor: "transparent",
        color: dark ? "#e2e8f0" : "#0f172a",
      },
      ".cm-scroller": {
        fontFamily,
        lineHeight: "1.55",
        overflow: "auto",
        paddingTop: "6px",
        paddingBottom: "6px",
      },
      ".cm-content": {
        padding: "0",
        caretColor: "transparent",
      },
      ".cm-line": {
        padding: "0 10px 0 8px",
      },
      ".cm-gutters": {
        backgroundColor: "transparent",
        color: dark ? "#64748b" : "#94a3b8",
        borderRight: `1px solid ${dark ? "rgba(148,163,184,0.16)" : "rgba(15,23,42,0.08)"}`,
        minWidth: "32px",
        userSelect: "none",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        padding: "0 8px 0 6px",
        minWidth: "24px",
        fontSize: `${Math.max(10.5, fontSize - 1)}px`,
        fontVariantNumeric: "tabular-nums",
      },
      ".cm-activeLine": {
        backgroundColor: dark ? "rgba(148,163,184,0.08)" : "rgba(15,23,42,0.035)",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "transparent",
        color: dark ? "#cbd5e1" : "#334155",
      },
      "&.cm-focused": {
        outline: "none",
      },
      ".cm-selectionBackground, ::selection": {
        backgroundColor: dark ? "rgba(96,165,250,0.28) !important" : "rgba(37,99,235,0.16) !important",
      },
    },
    { dark },
  );
}

export interface CodeMirrorViewProps {
  value: string;
  language: CodeMirrorLanguage;
  wordWrap?: boolean;
  showLineNumbers?: boolean;
  className?: string;
  ariaLabel?: string;
}

/**
 * Lightweight, read-only CodeMirror 6 viewer with line numbers, syntax highlighting,
 * theme syncing, and compartment reconfiguration (zero remounts on tab/option switches).
 */
export const CodeMirrorView = memo(function CodeMirrorView({
  value,
  language,
  wordWrap = false,
  showLineNumbers = true,
  className,
  ariaLabel = "Code preview",
}: CodeMirrorViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langComp = useRef(new Compartment());
  const themeComp = useRef(new Compartment());
  const wrapComp = useRef(new Compartment());
  const gutterComp = useRef(new Compartment());
  const dark = useDarkMode();
  const { settings, activeMonoFont } = useFontSettings();
  const fontSize = compactEditorFontSize(settings.editorFontSize);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
        drawSelection(),
        highlightActiveLine(),
        gutterComp.current.of(showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []),
        wrapComp.current.of(wordWrap ? EditorView.lineWrapping : []),
        langComp.current.of(languageExtension(language)),
        themeComp.current.of([
          buildTheme(dark, activeMonoFont.family, fontSize),
          syntaxHighlighting(dark ? darkHighlight : lightHighlight),
        ]),
      ],
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; updates are dispatched via compartments below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: langComp.current.reconfigure(languageExtension(language)),
    });
  }, [language]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: themeComp.current.reconfigure([
        buildTheme(dark, activeMonoFont.family, fontSize),
        syntaxHighlighting(dark ? darkHighlight : lightHighlight),
      ]),
    });
  }, [dark, activeMonoFont.family, fontSize]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: wrapComp.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    });
  }, [wordWrap]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: gutterComp.current.reconfigure(
        showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
      ),
    });
  }, [showLineNumbers]);

  return (
    <div
      ref={containerRef}
      className={cn("scroll-fade h-full min-h-0 w-full overflow-hidden bg-subtle/20", className)}
    />
  );
});
