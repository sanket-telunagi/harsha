import {
  acceptCompletion,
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
import { javascript, localCompletionSource } from "@codemirror/lang-javascript";
import {
  bracketMatching,
  foldEffect,
  foldGutter,
  foldKeymap,
  indentOnInput,
  unfoldEffect,
} from "@codemirror/language";
import { lintKeymap } from "@codemirror/lint";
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
import {
  createK6CompletionSource,
  createK6HoverDocs,
  K6_COMPLETION_OPTIONS,
  k6CompletionOptionClass,
} from "./k6-completions";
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

/**
 * Smooth, zero-flash fold/unfold animation using a single synchronized GPU sheet
 * transform across BOTH code lines and gutter elements (line numbers + fold chevrons),
 * scheduled via CM6's pre-paint `requestMeasure` hook so there is never a 1-frame jump.
 *
 * - Unfold: revealed lines & their gutter rows slide out from behind the header line
 *   with exact clip-path keyframes while everything below glides down in lockstep.
 * - Fold: everything below glides smoothly up into place while the fold pill settles in.
 * - Respects `prefers-reduced-motion` and cancels cleanly on rapid toggles.
 */
function createFoldAnimationExtension(): Extension {
  const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
  const UNFOLD_MS = 230;
  const FOLD_MS = 185;
  const CHEVRON_MS = 200;

  let activeAnims: Animation[] = [];
  const cancelActive = () => {
    for (const anim of activeAnims) {
      try {
        anim.cancel();
      } catch {
        // Ignore already-finished animations
      }
    }
    activeAnims = [];
  };
  const track = (anim: Animation) => {
    activeAnims.push(anim);
    anim.onfinish = () => {
      activeAnims = activeAnims.filter((a) => a !== anim);
    };
  };

  const animateChevron = (view: EditorView, headerTop: number, unfolding: boolean) => {
    const buttons = view.dom.querySelectorAll<HTMLElement>(".cm-foldGutter .lt-fold-btn");
    for (const btn of buttons) {
      const rect = btn.getBoundingClientRect();
      if (Math.abs(rect.top - headerTop) < 10) {
        const svg = btn.querySelector("svg");
        if (svg) {
          track(
            svg.animate(
              [
                { transform: unfolding ? "rotate(0deg)" : "rotate(90deg)" },
                { transform: unfolding ? "rotate(90deg)" : "rotate(0deg)" },
              ],
              { duration: CHEVRON_MS, easing: EASE },
            ),
          );
        }
        break;
      }
    }
  };

  /** Build exact clip-path keyframes so a revealed row never paints above `headerBottom`. */
  const buildRevealedKeyframes = (y0: number, height: number, totalH: number): Keyframe[] => {
    const clampedTotal = Math.max(1, totalH);
    const tEnter = Math.max(0, Math.min(1, (clampedTotal - (y0 + height)) / clampedTotal));
    const tFull = Math.max(tEnter, Math.min(1, (clampedTotal - y0) / clampedTotal));

    const frames: Keyframe[] = [
      {
        offset: 0,
        transform: `translateY(${-clampedTotal}px)`,
        clipPath: `inset(${height}px 0 0 0)`,
        opacity: 0.7,
      },
    ];
    if (tEnter > 0.01 && tEnter < 0.99) {
      frames.push({
        offset: tEnter,
        transform: `translateY(${-clampedTotal * (1 - tEnter)}px)`,
        clipPath: `inset(${height}px 0 0 0)`,
        opacity: 0.8,
      });
    }
    if (tFull > tEnter + 0.01 && tFull < 0.99) {
      frames.push({
        offset: tFull,
        transform: `translateY(${-clampedTotal * (1 - tFull)}px)`,
        clipPath: "inset(0px 0 0 0)",
        opacity: 1,
      });
    }
    frames.push({
      offset: 1,
      transform: "translateY(0px)",
      clipPath: "inset(0px 0 0 0)",
      opacity: 1,
    });
    return frames;
  };

  return EditorView.updateListener.of((update) => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const unfolds: Array<{ from: number; to: number }> = [];
    const folds: Array<{ from: number; to: number; lineDelta: number }> = [];
    for (const tr of update.transactions) {
      for (const effect of tr.effects) {
        if (effect.is(unfoldEffect)) {
          unfolds.push(effect.value);
        } else if (effect.is(foldEffect)) {
          const prevDoc = update.startState.doc;
          const safeFrom = Math.min(effect.value.from, prevDoc.length);
          const safeTo = Math.min(effect.value.to, prevDoc.length);
          const lineDelta = Math.max(
            1,
            prevDoc.lineAt(safeTo).number - prevDoc.lineAt(safeFrom).number,
          );
          folds.push({ ...effect.value, lineDelta });
        }
      }
    }
    if (unfolds.length === 0 && folds.length === 0) return;

    const view = update.view;
    cancelActive();

    // Run inside `requestMeasure` so animation starts BEFORE the browser paints the new state.
    view.requestMeasure({
      key: "lt-fold-anim",
      read() {
        if (!view.dom.isConnected) return null;
        const doc = view.state.doc;
        const scrollerHeight = Math.max(240, view.scrollDOM.clientHeight);
        const contentLines = Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-line"));
        const gutterRows = Array.from(
          view.dom.querySelectorAll<HTMLElement>(
            ".cm-lineNumbers .cm-gutterElement, .cm-foldGutter .cm-gutterElement",
          ),
        );

        const targetRange = unfolds[0];
        if (targetRange && targetRange.from <= doc.length) {
          const headerLine = doc.lineAt(targetRange.from);
          const headerCoords = view.coordsAtPos(headerLine.from);
          if (!headerCoords) return null;

          const safeTo = Math.min(targetRange.to, doc.length);
          const endLine = doc.lineAt(safeTo);
          const endCoords = view.coordsAtPos(endLine.from);
          const lineH = view.defaultLineHeight || 20;
          const headerBottom = headerCoords.bottom;
          const rawBottom = endCoords ? endCoords.bottom : headerBottom + lineH;
          const totalH = Math.min(Math.max(0, rawBottom - headerBottom), scrollerHeight);
          if (totalH < 4) return null;

          return {
            kind: "unfold" as const,
            headerTop: headerCoords.top,
            headerBottom,
            belowTop: headerBottom + totalH,
            totalH,
            lines: contentLines.map((el) => ({ el, rect: el.getBoundingClientRect() })),
            gutters: gutterRows.map((el) => ({ el, rect: el.getBoundingClientRect() })),
          };
        }

        const foldRange = folds[0];
        if (foldRange && foldRange.from <= doc.length) {
          const headerLine = doc.lineAt(foldRange.from);
          const headerCoords = view.coordsAtPos(headerLine.from);
          if (!headerCoords) return null;

          const lineH = view.defaultLineHeight || 20;
          const totalH = Math.min(foldRange.lineDelta * lineH, scrollerHeight);
          const placeholders = Array.from(
            view.contentDOM.querySelectorAll<HTMLElement>(".cm-foldPlaceholder"),
          ).filter((el) => Math.abs(el.getBoundingClientRect().top - headerCoords.top) < 10);

          return {
            kind: "fold" as const,
            headerTop: headerCoords.top,
            headerBottom: headerCoords.bottom,
            totalH,
            placeholders,
            lines: contentLines.map((el) => ({ el, rect: el.getBoundingClientRect() })),
            gutters: gutterRows.map((el) => ({ el, rect: el.getBoundingClientRect() })),
          };
        }

        return null;
      },
      write(plan) {
        if (!plan || !view.dom.isConnected) return;

        if (plan.kind === "unfold") {
          animateChevron(view, plan.headerTop, true);
          const { headerBottom, belowTop, totalH } = plan;

          for (const { el, rect } of [...plan.lines, ...plan.gutters]) {
            if (rect.top >= headerBottom - 2 && rect.top < belowTop - 2) {
              const y0 = Math.max(0, rect.top - headerBottom);
              track(
                el.animate(buildRevealedKeyframes(y0, rect.height, totalH), {
                  duration: UNFOLD_MS,
                  easing: EASE,
                }),
              );
            } else if (rect.top >= belowTop - 2) {
              track(
                el.animate(
                  [{ transform: `translateY(${-totalH}px)` }, { transform: "translateY(0px)" }],
                  { duration: UNFOLD_MS, easing: EASE },
                ),
              );
            }
          }
          return;
        }

        // Smooth fold: glide rows below up into place + gently pop in the fold pill.
        animateChevron(view, plan.headerTop, false);
        const { headerBottom, totalH } = plan;
        for (const { el, rect } of [...plan.lines, ...plan.gutters]) {
          if (rect.top >= headerBottom - 2) {
            track(
              el.animate(
                [{ transform: `translateY(${totalH}px)` }, { transform: "translateY(0px)" }],
                { duration: FOLD_MS, easing: EASE },
              ),
            );
          }
        }
        for (const pill of plan.placeholders) {
          track(
            pill.animate(
              [
                { opacity: 0, transform: "scale(0.84)" },
                { opacity: 1, transform: "scale(1)" },
              ],
              { duration: FOLD_MS, easing: EASE },
            ),
          );
        }
      },
    });
  });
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
      foldGutter({
        markerDOM(open) {
          const btn = document.createElement("span");
          btn.className = "lt-fold-btn";
          btn.dataset.open = open ? "true" : "false";
          btn.setAttribute("aria-label", open ? "Fold block" : "Unfold block");
          const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svg.setAttribute("viewBox", "0 0 16 16");
          svg.setAttribute("fill", "none");
          svg.setAttribute("stroke", "currentColor");
          svg.setAttribute("stroke-width", "1.75");
          svg.setAttribute("stroke-linecap", "round");
          svg.setAttribute("stroke-linejoin", "round");
          const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("d", "M6 4l4 4-4 4");
          svg.appendChild(path);
          btn.appendChild(svg);
          return btn;
        },
      }),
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
            ? [createK6CompletionSource(() => ctxRef.current), localCompletionSource]
            : undefined,
        activateOnTyping: true,
        icons: false,
        maxRenderedOptions: 60,
        optionClass: k6CompletionOptionClass,
        addToOptions: K6_COMPLETION_OPTIONS,
      }),
      tooltips({ parent: document.body }),
      createFoldAnimationExtension(),
      initialSyntax === "javascript" || initialSyntax === "typescript" ? createK6HoverDocs() : [],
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
        {
          key: "Tab",
          run: acceptCompletion,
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
