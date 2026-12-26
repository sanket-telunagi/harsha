import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

/**
 * Calm, high-contrast CodeMirror 6 theme aligned with Tester's theme.css tokens.
 * Uses subtle pastel-balanced accents so long authoring sessions stay easy on the eyes.
 */
export function buildCm6Theme(dark: boolean, fontFamily: string, fontSize: number): Extension {
  const editorTheme = EditorView.theme(
    {
      "&": {
        height: "100%",
        backgroundColor: "var(--color-canvas)",
        color: "var(--color-primary)",
        fontSize: `${fontSize}px`,
        fontFamily,
      },
      ".cm-scroller": {
        fontFamily,
        lineHeight: "1.6",
        overflow: "auto",
      },
      ".cm-content": {
        padding: "10px 0 28px",
        caretColor: dark ? "#e2e8f0" : "#0f172a",
      },
      ".cm-line": {
        padding: "0 14px",
      },
      ".cm-gutters": {
        backgroundColor: "var(--color-canvas)",
        color: "var(--color-secondary)",
        borderRight: "1px solid color-mix(in srgb, var(--color-line) 55%, transparent)",
        paddingLeft: "6px",
        paddingRight: "4px",
        fontSize: `${Math.max(10, fontSize - 1)}px`,
        userSelect: "none",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "transparent",
        color: "var(--color-primary)",
        fontWeight: "500",
      },
      ".cm-activeLine": {
        backgroundColor: dark ? "rgba(255,255,255,0.035)" : "rgba(15,23,42,0.03)",
      },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
        backgroundColor: dark ? "rgba(56,189,248,0.22)" : "rgba(14,165,233,0.18)",
      },
      ".cm-cursor": {
        borderLeftWidth: "1.5px",
        borderLeftColor: dark ? "#e2e8f0" : "#0f172a",
      },
      ".cm-foldGutter .cm-gutterElement": {
        padding: "0 4px",
        color: "var(--color-secondary)",
        opacity: "0.55",
      },
      ".cm-foldGutter .cm-gutterElement:hover": {
        opacity: "1",
        color: "var(--color-primary)",
      },
      ".cm-tooltip": {
        zIndex: "9999",
        maxWidth: "360px",
        backgroundColor: dark ? "#141923" : "#ffffff",
        border: dark ? "1px solid rgba(255,255,255,0.1)" : "1px solid rgba(15,23,42,0.08)",
        borderRadius: "10px",
        boxShadow: dark
          ? "0 12px 32px rgba(0,0,0,0.48), 0 2px 6px rgba(0,0,0,0.28)"
          : "0 10px 28px rgba(15,23,42,0.10), 0 2px 6px rgba(15,23,42,0.05)",
        color: dark ? "#eef2f8" : "#0f172a",
        overflow: "hidden",
      },
      ".cm-tooltip-autocomplete > ul": {
        fontFamily: "var(--font-mono)",
        fontSize: "12px",
        maxHeight: "240px",
        padding: "4px",
      },
      ".cm-tooltip-autocomplete > ul > li": {
        padding: "6px 10px",
        gap: "10px",
        borderRadius: "6px",
        lineHeight: "1.35",
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: dark ? "rgba(45,212,191,0.14)" : "#f0fdfa",
        color: dark ? "#f8fafc" : "#0f172a",
      },
      ".cm-completionDetail": {
        color: dark ? "#94a3b8" : "#64748b",
        fontStyle: "normal",
        fontSize: "10.5px",
        marginLeft: "auto",
      },
      ".cm-lintRange-warning": {
        textDecoration: "underline wavy rgba(245, 158, 11, 0.75) 1px",
      },
      ".cm-lintRange-error": {
        textDecoration: "underline wavy rgba(239, 68, 68, 0.85) 1px",
      },
      ".cm-lintRange-info": {
        textDecoration: "underline dotted rgba(56, 189, 248, 0.65) 1px",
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
        backgroundColor: dark ? "rgba(45,212,191,0.10)" : "#f0fdfa",
        color: dark ? "#e2e8f0" : "#0f172a",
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
        backgroundColor: dark ? "rgba(56,189,248,0.18)" : "rgba(14,165,233,0.14)",
        outline: dark ? "1px solid rgba(56,189,248,0.4)" : "1px solid rgba(14,165,233,0.35)",
        borderRadius: "2px",
      },
    },
    { dark },
  );

  const highlight = HighlightStyle.define(
    dark
      ? [
          { tag: [t.keyword, t.controlKeyword, t.moduleKeyword], color: "#c4b5fd" },
          { tag: [t.string, t.special(t.string)], color: "#6ee7b7" },
          {
            tag: [t.comment, t.lineComment, t.blockComment],
            color: "#64748b",
            fontStyle: "italic",
          },
          { tag: [t.number, t.bool, t.null], color: "#fbbf24" },
          { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#7dd3fc" },
          { tag: [t.className, t.typeName, t.namespace], color: "#93c5fd" },
          { tag: [t.propertyName, t.attributeName], color: "#cbd5e1" },
          { tag: [t.variableName], color: "#e2e8f0" },
          { tag: [t.operator, t.punctuation], color: "#94a3b8" },
          { tag: [t.regexp], color: "#fca5a5" },
          { tag: [t.tagName], color: "#f9a8d4" },
        ]
      : [
          { tag: [t.keyword, t.controlKeyword, t.moduleKeyword], color: "#6d28d9" },
          { tag: [t.string, t.special(t.string)], color: "#047857" },
          {
            tag: [t.comment, t.lineComment, t.blockComment],
            color: "#64748b",
            fontStyle: "italic",
          },
          { tag: [t.number, t.bool, t.null], color: "#b45309" },
          { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#0369a1" },
          { tag: [t.className, t.typeName, t.namespace], color: "#1d4ed8" },
          { tag: [t.propertyName, t.attributeName], color: "#334155" },
          { tag: [t.variableName], color: "#0f172a" },
          { tag: [t.operator, t.punctuation], color: "#64748b" },
          { tag: [t.regexp], color: "#be123c" },
          { tag: [t.tagName], color: "#be185d" },
        ],
  );

  return [editorTheme, syntaxHighlighting(highlight)];
}
