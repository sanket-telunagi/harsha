import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  toggleComment,
} from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from "@codemirror/language";
import { lintGutter, lintKeymap } from "@codemirror/lint";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
  tooltips,
} from "@codemirror/view";
import { forwardRef, memo, useEffect, useImperativeHandle, useRef } from "react";
import { compactEditorFontSize, useFontSettings } from "@/lib/font-settings";
import { useDarkMode } from "@/lib/use-dark-mode";
import { cn } from "@/lib/utils";
import type { EnvironmentView, ProjectFileView } from "../api";
import type { EditorSyntax } from "../engine-registry";
import { buildCm6Theme } from "./cm6-theme";
import { createK6CompletionSource } from "./k6-completions";
import { createK6Linter } from "./k6-linter";

export interface Cm6K6EditorHandle {
  getValue: () => string;
  setValue: (next: string) => void;
  insertText: (snippet: string) => void;
  focus: () => void;
  toggleComment: () => void;
}

export interface Cm6K6EditorProps {
  /** Initial buffer text loaded when `docKey` mounts or changes. Uncontrolled for 60 FPS typing. */
  initialValue: string;
  /** Unique buffer key (typically fileId). Switching docKey swaps the CM6 EditorState cleanly. */
  docKey: string;
  path: string;
  syntax: EditorSyntax;
  isScenario: boolean;
  wordWrap?: boolean;
  readOnly?: boolean;
  activeEnvironment: EnvironmentView | null;
  projectFiles: ProjectFileView[];
  onChange?: (content: string) => void;
  onSave?: () => void;
  onRun?: () => void;
  className?: string;
}

async function loadGrammar(syntax: EditorSyntax): Promise<Extension> {
  if (syntax === "javascript") return javascript({ jsx: false });
  if (syntax === "typescript") return javascript({ typescript: true, jsx: false });
  if (syntax === "json") {
    const mod = await import("@codemirror/lang-json");
    return mod.json();
  }
  if (syntax === "xml") {
    const mod = await import("@codemirror/lang-xml");
    return mod.xml();
  }
  if (syntax === "python") {
    const mod = await import("@codemirror/lang-python");
    return mod.python();
  }
  return [];
}

/**
 * Lightweight, uncontrolled CodeMirror 6 editor with k6 autocomplete,
 * live `__ENV.*` variable suggestions, relative project path completion,
 * and non-blocking inline k6 diagnostics.
 *
 * Replaces eager Monaco + 6.8 MB `ts.worker` for instant workbench boot.
 */
export const Cm6K6Editor = memo(
  forwardRef<Cm6K6EditorHandle, Cm6K6EditorProps>(function Cm6K6Editor(
    {
      initialValue,
      docKey,
      path,
      syntax,
      isScenario,
      wordWrap = true,
      readOnly = false,
      activeEnvironment,
      projectFiles,
      onChange,
      onSave,
      onRun,
      className,
    },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const dark = useDarkMode();
    const { settings: fontSettings, activeMonoFont } = useFontSettings();

    // Dynamic compartments so theme / wrap / grammar / readonly update without destroying undo history.
    const themeComp = useRef(new Compartment());
    const wrapComp = useRef(new Compartment());
    const langComp = useRef(new Compartment());
    const readOnlyComp = useRef(new Compartment());
    const lintComp = useRef(new Compartment());

    // Always-fresh refs for CM6 extensions & keymaps (avoids stale closures & re-renders).
    const ctxRef = useRef({
      currentPath: path,
      isScenario,
      activeEnvironment,
      projectFiles,
    });
    ctxRef.current = { currentPath: path, isScenario, activeEnvironment, projectFiles };

    const callbacksRef = useRef({ onChange, onSave, onRun });
    callbacksRef.current = { onChange, onSave, onRun };

    // Keep per-file EditorState in memory while mounted so undo/redo + scroll survive tab switches.
    const statesRef = useRef(new Map<string, EditorState>());
    const activeDocKeyRef = useRef(docKey);

    const fontSize = compactEditorFontSize(fontSettings.editorFontSize);
    const fontFamily = activeMonoFont.family;

    const createExtensions = (initialSyntax: EditorSyntax): Extension[] => [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter({ openText: "▾", closedText: "▸" }),
      drawSelection(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      rectangularSelection(),
      highlightActiveLine(),
      autocompletion({
        override:
          initialSyntax === "javascript" || initialSyntax === "typescript"
            ? [createK6CompletionSource(() => ctxRef.current)]
            : undefined,
        activateOnTyping: true,
        icons: true,
      }),
      lintGutter(),
      tooltips({ parent: document.body }),
      lintComp.current.of(
        initialSyntax === "javascript" || initialSyntax === "typescript"
          ? createK6Linter(() => ctxRef.current)
          : [],
      ),
      langComp.current.of(
        initialSyntax === "javascript"
          ? javascript()
          : initialSyntax === "typescript"
            ? javascript({ typescript: true })
            : [],
      ),
      wrapComp.current.of(wordWrap ? EditorView.lineWrapping : []),
      readOnlyComp.current.of(EditorState.readOnly.of(readOnly)),
      themeComp.current.of(buildCm6Theme(dark, fontFamily, fontSize)),
      EditorView.contentAttributes.of({
        "aria-label": `Code editor for ${path}`,
        spellcheck: "false",
      }),
      keymap.of([
        {
          key: "Mod-s",
          run: () => {
            callbacksRef.current.onSave?.();
            return true;
          },
        },
        {
          key: "Mod-Enter",
          run: () => {
            callbacksRef.current.onRun?.();
            return true;
          },
        },
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        ...lintKeymap,
        indentWithTab,
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          callbacksRef.current.onChange?.(update.state.doc.toString());
        }
      }),
    ];

    // Mount CM6 EditorView once.
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      const initialState =
        statesRef.current.get(docKey) ??
        EditorState.create({
          doc: initialValue,
          extensions: createExtensions(syntax),
        });
      statesRef.current.set(docKey, initialState);
      activeDocKeyRef.current = docKey;

      const view = new EditorView({ state: initialState, parent: host });
      viewRef.current = view;

      // Lazy-load non-JS grammars (JSON, XML/JMX, Python/Locust).
      if (syntax !== "javascript" && syntax !== "typescript" && syntax !== "text") {
        let cancelled = false;
        void loadGrammar(syntax).then((ext) => {
          if (!cancelled && viewRef.current) {
            viewRef.current.dispatch({ effects: langComp.current.reconfigure(ext) });
          }
        });
        return () => {
          cancelled = true;
          statesRef.current.set(activeDocKeyRef.current, view.state);
          view.destroy();
          viewRef.current = null;
        };
      }

      return () => {
        statesRef.current.set(activeDocKeyRef.current, view.state);
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Switch active buffer state cleanly when `docKey` changes (preserves undo history per tab).
    useEffect(() => {
      const view = viewRef.current;
      if (!view || activeDocKeyRef.current === docKey) return;

      statesRef.current.set(activeDocKeyRef.current, view.state);
      activeDocKeyRef.current = docKey;

      const existing = statesRef.current.get(docKey);
      const nextState =
        existing ??
        EditorState.create({
          doc: initialValue,
          extensions: createExtensions(syntax),
        });
      statesRef.current.set(docKey, nextState);
      view.setState(nextState);

      // Ensure dynamic compartments match current props after swapping state.
      view.dispatch({
        effects: [
          themeComp.current.reconfigure(buildCm6Theme(dark, fontFamily, fontSize)),
          wrapComp.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
          readOnlyComp.current.reconfigure(EditorState.readOnly.of(readOnly)),
        ],
      });

      if (syntax !== "javascript" && syntax !== "typescript" && syntax !== "text") {
        let cancelled = false;
        void loadGrammar(syntax).then((ext) => {
          if (!cancelled && viewRef.current && activeDocKeyRef.current === docKey) {
            viewRef.current.dispatch({ effects: langComp.current.reconfigure(ext) });
          }
        });
        return () => {
          cancelled = true;
        };
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docKey]);

    // Sync theme & font settings.
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: themeComp.current.reconfigure(buildCm6Theme(dark, fontFamily, fontSize)),
      });
    }, [dark, fontFamily, fontSize]);

    // Sync word wrap.
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: wrapComp.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
      });
    }, [wordWrap]);

    // Sync readOnly.
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: readOnlyComp.current.reconfigure(EditorState.readOnly.of(readOnly)),
      });
    }, [readOnly]);

    useImperativeHandle(
      ref,
      () => ({
        getValue: () => viewRef.current?.state.doc.toString() ?? "",
        setValue: (next: string) => {
          const view = viewRef.current;
          if (!view) return;
          const current = view.state.doc.toString();
          if (current === next) return;
          view.dispatch({
            changes: { from: 0, to: current.length, insert: next },
          });
        },
        insertText: (snippet: string) => {
          const view = viewRef.current;
          if (!view) return;
          // Strip Monaco-style placeholders if passed directly.
          const cleaned = snippet.replace(
            /\$\{([^}:]*)(?::([^}]*))?\}/g,
            (_, a, b) => b ?? a ?? "",
          );
          const sel = view.state.selection.main;
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: cleaned },
            selection: { anchor: sel.from + cleaned.length },
          });
          view.focus();
        },
        focus: () => {
          viewRef.current?.focus();
        },
        toggleComment: () => {
          if (viewRef.current) toggleComment(viewRef.current);
        },
      }),
      [],
    );

    return (
      <div
        ref={hostRef}
        className={cn(
          "loadtest-cm6 relative h-full min-h-0 w-full min-w-0 overflow-hidden bg-canvas",
          className,
        )}
      />
    );
  }),
);
