import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

/**
 * Vibrant yet balanced CodeMirror 6 theme matching Tester's canvas chrome,
 * crisp 1px split alignment, animated SVG fold chevrons, slim lint dots,
 * and compact autocomplete / VS Code–style documentation cards.
 */
export function buildCm6Theme(dark: boolean, fontFamily: string, fontSize: number): Extension {
  const editorTheme = EditorView.theme(
    {
      "&": {
        height: "100%",
        backgroundColor: "var(--color-canvas)",
        color: dark ? "#e6edf3" : "#1e293b",
        fontSize: `${fontSize}px`,
        fontFamily,
      },
      ".cm-scroller": {
        fontFamily,
        lineHeight: "1.65",
        overflow: "auto",
      },
      ".cm-content": {
        padding: "12px 0 40px",
        caretColor: dark ? "#79c0ff" : "#2563eb",
      },
      ".cm-line": {
        padding: "0 14px 0 4px",
      },
      /* Minimal borderless gutter: tight line numbers + animated fold chevrons */
      ".cm-gutters": {
        backgroundColor: "var(--color-canvas)",
        color: dark ? "#5b6577" : "#94a3b8",
        borderRight: "none",
        paddingLeft: "2px",
        paddingRight: "0",
        fontSize: `${Math.max(10.5, fontSize - 0.5)}px`,
        fontVariantNumeric: "tabular-nums",
        userSelect: "none",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        minWidth: "22px",
        padding: "0 2px 0 4px",
        textAlign: "right",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "transparent",
        color: dark ? "#e6edf3" : "#0f172a",
        fontWeight: "600",
      },
      ".cm-activeLine": {
        backgroundColor: dark ? "rgba(121,192,255,0.055)" : "rgba(37,99,235,0.04)",
      },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
        backgroundColor: dark ? "rgba(121,192,255,0.22)" : "rgba(37,99,235,0.14)",
      },
      ".cm-cursor": {
        borderLeftWidth: "1.5px",
        borderLeftColor: dark ? "#79c0ff" : "#2563eb",
      },
      /* Animated SVG fold chevrons — visible, tactile, and larger */
      ".cm-foldGutter": {
        width: "16px",
      },
      ".cm-foldGutter .cm-gutterElement": {
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "0",
      },
      ".lt-fold-btn": {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: "16px",
        height: "16px",
        borderRadius: "4px",
        color: dark ? "#7d8798" : "#64748b",
        opacity: "0.52",
        cursor: "pointer",
        transition:
          "opacity 150ms ease, color 140ms ease, background-color 140ms ease, transform 170ms cubic-bezier(0.22, 1, 0.36, 1)",
      },
      ".lt-fold-btn svg": {
        width: "12px",
        height: "12px",
        transition: "transform 170ms cubic-bezier(0.22, 1, 0.36, 1)",
      },
      ".lt-fold-btn[data-open='true'] svg": {
        transform: "rotate(90deg)",
      },
      ".lt-fold-btn[data-open='false']": {
        opacity: "0.95",
        color: dark ? "#79c0ff" : "#2563eb",
        backgroundColor: dark ? "rgba(121,192,255,0.12)" : "rgba(37,99,235,0.08)",
      },
      ".lt-fold-btn[data-open='false'] svg": {
        transform: "rotate(0deg)",
      },
      ".cm-gutters:hover .lt-fold-btn": {
        opacity: "0.85",
      },
      ".lt-fold-btn:hover": {
        opacity: "1 !important",
        color: dark ? "#e6edf3" : "#0f172a",
        backgroundColor: dark ? "rgba(255,255,255,0.09)" : "rgba(15,23,42,0.07)",
        transform: "scale(1.06)",
      },
      ".cm-foldPlaceholder": {
        backgroundColor: dark ? "rgba(121,192,255,0.12)" : "rgba(37,99,235,0.08)",
        border: dark ? "1px solid rgba(121,192,255,0.28)" : "1px solid rgba(37,99,235,0.22)",
        color: dark ? "#79c0ff" : "#2563eb",
        borderRadius: "4px",
        padding: "0 5px",
        margin: "0 3px",
        fontSize: "10.5px",
        lineHeight: "1.2",
        verticalAlign: "middle",
        cursor: "pointer",
      },
      /* Compact, crisp tooltip & autocomplete styling */
      ".cm-tooltip": {
        zIndex: "9999",
        maxWidth: "360px",
        backgroundColor: dark ? "#141821" : "#ffffff",
        border: dark ? "1px solid rgba(255,255,255,0.09)" : "1px solid rgba(15,23,42,0.08)",
        borderRadius: "8px",
        boxShadow: dark
          ? "0 10px 28px rgba(0,0,0,0.48), 0 2px 6px rgba(0,0,0,0.28)"
          : "0 8px 24px rgba(15,23,42,0.08), 0 1px 4px rgba(15,23,42,0.05)",
        color: dark ? "#e2e8f0" : "#1f2937",
        overflow: "hidden",
      },
      ".cm-tooltip.cm-tooltip-autocomplete": {
        margin: "4px 0",
        maxWidth: "390px",
        overflow: "visible",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul": {
        fontFamily: "var(--font-mono)",
        fontSize: "11.5px",
        minWidth: "240px",
        maxWidth: "390px",
        maxHeight: "248px",
        padding: "4px",
        margin: "0",
        display: "flex",
        flexDirection: "column",
        gap: "1px",
        overflowY: "auto",
        overflowX: "hidden",
        borderRadius: "8px",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
        display: "flex",
        alignItems: "center",
        gap: "7px",
        minHeight: "25px",
        padding: "4px 8px",
        borderRadius: "5px",
        lineHeight: "1.25",
        cursor: "pointer",
        transition: "background-color 70ms ease",
      },
      /* VS Code–style compact documentation side card & hover card */
      ".cm-tooltip.cm-completionInfo": {
        padding: "8px 11px",
        maxWidth: "310px",
        minWidth: "210px",
        whiteSpace: "normal",
        borderRadius: "8px",
        backgroundColor: dark ? "#141821" : "#ffffff",
        border: dark ? "1px solid rgba(255,255,255,0.09)" : "1px solid rgba(15,23,42,0.08)",
        boxShadow: dark
          ? "0 10px 28px rgba(0,0,0,0.48), 0 2px 6px rgba(0,0,0,0.28)"
          : "0 8px 24px rgba(15,23,42,0.08), 0 1px 4px rgba(15,23,42,0.05)",
      },
      ".cm-completionInfo.cm-completionInfo-right": { marginLeft: "6px" },
      ".cm-completionInfo.cm-completionInfo-left": { marginRight: "6px" },
      ".lt-doc": {
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        fontFamily: "var(--font-sans)",
      },
      ".lt-doc-hover": {
        padding: "8px 11px",
        maxWidth: "320px",
      },
      ".lt-doc-head": {
        display: "flex",
        alignItems: "baseline",
        justifyContent: "space-between",
        gap: "10px",
        borderBottom: dark ? "1px solid rgba(255,255,255,0.07)" : "1px solid rgba(15,23,42,0.06)",
        paddingBottom: "5px",
      },
      ".lt-doc-sig": {
        fontFamily: "var(--font-mono)",
        fontSize: "11px",
        fontWeight: "600",
        color: dark ? "#a8b8f5" : "#4d55b8",
        wordBreak: "break-word",
      },
      ".lt-doc-mod": {
        fontFamily: "var(--font-mono)",
        fontSize: "9.5px",
        color: dark ? "#6e7787" : "#8b95a5",
        flexShrink: "0",
      },
      ".lt-doc-body": {
        margin: "0",
        fontSize: "11.5px",
        lineHeight: "1.45",
        color: dark ? "#cbd5e1" : "#374151",
      },
      ".lt-doc-example": {
        margin: "0",
        padding: "6px 8px",
        borderRadius: "5px",
        backgroundColor: dark ? "rgba(0,0,0,0.28)" : "#f8fafc",
        border: dark ? "1px solid rgba(255,255,255,0.06)" : "1px solid rgba(15,23,42,0.06)",
        fontFamily: "var(--font-mono)",
        fontSize: "10.5px",
        lineHeight: "1.45",
        color: dark ? "#d8dee9" : "#303540",
        overflowX: "auto",
        whiteSpace: "pre",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul > li:hover:not([aria-selected])": {
        backgroundColor: dark ? "rgba(255,255,255,0.04)" : "rgba(15,23,42,0.03)",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: dark ? "rgba(45,212,191,0.12)" : "#f0fdfa",
        color: dark ? "#f8fafc" : "#0f172a",
      },
      ".cm-tooltip-autocomplete .cm-completionLabel": {
        fontFamily: "var(--font-mono)",
        fontSize: "12px",
        fontWeight: "450",
        flexShrink: "0",
      },
      ".cm-tooltip-autocomplete .cm-completionMatchedText": {
        textDecoration: "none",
        fontWeight: "650",
        color: dark ? "#5eead4" : "#0f766e",
      },
      ".cm-tooltip-autocomplete .cm-completionDetail": {
        marginLeft: "auto",
        paddingLeft: "18px",
        fontFamily: "var(--font-mono)",
        fontSize: "10.5px",
        fontStyle: "normal",
        color: dark ? "#6e7787" : "#8b95a5",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      },
      /* Quiet unboxed kind glyphs */
      ".lt-ck-ico": {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: "13px",
        flexShrink: "0",
        fontFamily: "var(--font-mono)",
        fontSize: "10.5px",
        fontStyle: "italic",
        fontWeight: "600",
        opacity: "0.8",
        userSelect: "none",
      },
      ".lt-ck-ico-function, .lt-ck-ico-method": { color: dark ? "#8ea4f0" : "#5a63c4" },
      ".lt-ck-ico-class, .lt-ck-ico-namespace": { color: dark ? "#88b2d9" : "#4b76a8" },
      ".lt-ck-ico-variable, .lt-ck-ico-constant": { color: dark ? "#d4a97d" : "#a8703b" },
      ".lt-ck-ico-property": { color: dark ? "#94a3b8" : "#64748b" },
      ".lt-ck-ico-keyword": { color: dark ? "#9ba3eb" : "#666ed0" },
      ".lt-ck-ico-snippet, .lt-ck-ico-text": {
        color: dark ? "#8cc49e" : "#5e8f6b",
        fontStyle: "normal",
      },
      /* Restrained label colors aligned to editor palette */
      ".lt-ck-opt-function .cm-completionLabel, .lt-ck-opt-method .cm-completionLabel": {
        color: dark ? "#a8b8f5" : "#4d55b8",
      },
      ".lt-ck-opt-keyword .cm-completionLabel": {
        color: dark ? "#9ba3eb" : "#666ed0",
      },
      ".lt-ck-opt-class .cm-completionLabel, .lt-ck-opt-namespace .cm-completionLabel": {
        color: dark ? "#93b9dc" : "#3f6a9c",
      },
      ".lt-ck-opt-snippet .cm-completionLabel, .lt-ck-opt-text .cm-completionLabel": {
        color: dark ? "#8cc49e" : "#4c7d5a",
      },
      ".lt-ck-opt-variable .cm-completionLabel, .lt-ck-opt-property .cm-completionLabel": {
        color: dark ? "#d8dee9" : "#303540",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul::-webkit-scrollbar": {
        width: "5px",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul::-webkit-scrollbar-track": {
        background: "transparent",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul::-webkit-scrollbar-thumb": {
        backgroundColor: dark ? "rgba(148,163,184,0.22)" : "rgba(100,116,139,0.20)",
        borderRadius: "9999px",
      },
      ".cm-lintRange-warning": {
        textDecoration: "underline wavy rgba(217, 119, 6, 0.55) 1px",
      },
      ".cm-lintRange-error": {
        textDecoration: "underline wavy rgba(220, 38, 38, 0.72) 1px",
      },
      ".cm-lintRange-info": {
        textDecoration: "underline dotted rgba(99, 102, 241, 0.5) 1px",
      },
      ".cm-tooltip-lint": {
        padding: "0",
        fontSize: "12px",
        fontFamily: "var(--font-sans)",
      },
      ".cm-diagnostic": {
        padding: "8px 12px",
        lineHeight: "1.45",
        borderLeft: "none",
      },
      ".cm-diagnostic-warning": {
        backgroundColor: dark ? "rgba(245,158,11,0.10)" : "#fffbeb",
        color: dark ? "#fde68a" : "#78350f",
      },
      ".cm-diagnostic-error": {
        backgroundColor: dark ? "rgba(239,68,68,0.12)" : "#fef2f2",
        color: dark ? "#fecaca" : "#7f1d1d",
      },
      ".cm-diagnostic-info": {
        backgroundColor: dark ? "rgba(99,102,241,0.10)" : "#eef2ff",
        color: dark ? "#e2e8f0" : "#1e293b",
      },
      ".cm-diagnosticSource": {
        display: "inline-block",
        marginLeft: "6px",
        fontFamily: "var(--font-mono)",
        fontSize: "10px",
        fontWeight: "600",
        letterSpacing: "0.02em",
        color: dark ? "#94a3b8" : "#64748b",
        opacity: "0.85",
      },
      ".cm-matchingBracket": {
        backgroundColor: dark ? "rgba(155,163,235,0.18)" : "rgba(99,102,241,0.11)",
        outline: dark ? "1px solid rgba(155,163,235,0.34)" : "1px solid rgba(99,102,241,0.28)",
        borderRadius: "2px",
      },
    },
    { dark },
  );

  // Rich, balanced multi-color palette for fast visual scanning in dark & light modes.
  const highlight = HighlightStyle.define(
    dark
      ? [
          { tag: [t.keyword, t.moduleKeyword, t.definitionKeyword], color: "#c4a7ff" },
          { tag: [t.controlKeyword], color: "#f0a3c7" },
          { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#79c0ff" },
          { tag: [t.definition(t.variableName), t.definition(t.propertyName)], color: "#e6edf3" },
          { tag: [t.string, t.special(t.string)], color: "#7ee7a8" },
          {
            tag: [t.comment, t.lineComment, t.blockComment],
            color: "#738096",
            fontStyle: "italic",
          },
          { tag: [t.number], color: "#f2b880" },
          { tag: [t.bool, t.null, t.atom], color: "#ff9b85" },
          { tag: [t.className, t.typeName, t.namespace], color: "#56d4dd" },
          { tag: [t.propertyName, t.attributeName], color: "#a5d6ff" },
          { tag: [t.variableName], color: "#e6edf3" },
          { tag: [t.operator], color: "#93c5fd" },
          { tag: [t.punctuation], color: "#7d8798" },
          { tag: [t.regexp], color: "#ffa198" },
          { tag: [t.tagName], color: "#7ee787" },
        ]
      : [
          { tag: [t.keyword, t.moduleKeyword, t.definitionKeyword], color: "#7c3aed" },
          { tag: [t.controlKeyword], color: "#a21caf" },
          { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#2563eb" },
          { tag: [t.definition(t.variableName), t.definition(t.propertyName)], color: "#0f172a" },
          { tag: [t.string, t.special(t.string)], color: "#15803d" },
          {
            tag: [t.comment, t.lineComment, t.blockComment],
            color: "#7c8696",
            fontStyle: "italic",
          },
          { tag: [t.number], color: "#b45309" },
          { tag: [t.bool, t.null, t.atom], color: "#c2410c" },
          { tag: [t.className, t.typeName, t.namespace], color: "#0f766e" },
          { tag: [t.propertyName, t.attributeName], color: "#0369a1" },
          { tag: [t.variableName], color: "#1e293b" },
          { tag: [t.operator], color: "#4f46e5" },
          { tag: [t.punctuation], color: "#64748b" },
          { tag: [t.regexp], color: "#be123c" },
          { tag: [t.tagName], color: "#047857" },
        ],
  );

  return [editorTheme, syntaxHighlighting(highlight)];
}
