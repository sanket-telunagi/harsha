import { AlertTriangle, Check, Copy, Eye, EyeOff, Lock } from "lucide-react";
import * as React from "react";
import { HoverCard, HoverCardContent, useHoverCard } from "@/components/ui/hover-card";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { relativeTime, variableTokens } from "../model";

export type VariableSource = "session" | "environment" | "collection" | "dynamic";

export interface ResolvedVariable {
  name: string;
  /** `null` when the variable is not set anywhere. */
  value: string | null;
  source: VariableSource | null;
  /** Human label such as `Environment · Staging`. */
  sourceLabel: string;
  secret: boolean;
  /** Source environment or collection update time, in Unix milliseconds. */
  updatedAt?: number;
}

export type VariableResolver = (name: string) => ResolvedVariable;

const VariableContext = React.createContext<VariableResolver | null>(null);
const VariableListContext = React.createContext<ResolvedVariable[]>([]);

export function VariableProvider({
  resolve,
  variables = [],
  children,
}: {
  resolve: VariableResolver;
  variables?: ResolvedVariable[];
  children?: React.ReactNode;
}) {
  return (
    <VariableContext.Provider value={resolve}>
      <VariableListContext.Provider value={variables}>{children}</VariableListContext.Provider>
    </VariableContext.Provider>
  );
}

export function useVariableResolver(): VariableResolver | null {
  return React.useContext(VariableContext);
}

export function useVariableList(): ResolvedVariable[] {
  return React.useContext(VariableListContext);
}

const PREVIEW_CHARS = 2000;

export function VariablePreview({ variable }: { variable: ResolvedVariable }) {
  const [revealed, setRevealed] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const missing = variable.value === null;
  const shown =
    variable.value === null
      ? ""
      : variable.secret && !revealed
        ? "•".repeat(Math.min(variable.value.length || 8, 24))
        : variable.value;
  const copyValue = async () => {
    if (variable.value === null) return;
    try {
      await navigator.clipboard.writeText(variable.value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      console.error("Could not copy API variable value", error);
      toast.error("Could not copy variable value", "Clipboard access was denied.");
    }
  };
  const exactUpdatedAt =
    variable.updatedAt === undefined
      ? null
      : new Intl.DateTimeFormat(undefined, {
          dateStyle: "full",
          timeStyle: "long",
        }).format(variable.updatedAt);

  return (
    <div className="flex min-w-200 flex-col gap-8">
      <div className="flex items-center justify-between gap-12">
        <span className="truncate font-mono text-body font-semibold text-primary">
          {variable.name}
        </span>
        <span
          className={cn(
            "shrink-0 rounded-full px-8 py-2 text-eyebrow font-semibold uppercase tracking-wide",
            missing ? "bg-[#B42318]/10 text-[#B42318]" : "bg-[#047857]/10 text-[#047857]",
          )}
        >
          {missing ? "Not set" : "Set"}
        </span>
      </div>
      {missing ? (
        <p className="flex items-start gap-6 text-caption text-secondary">
          <AlertTriangle className="mt-2 size-13 shrink-0 text-[#B42318]" />
          Not defined in the active environment, the collection, or this session. It will be sent
          literally as {"{{"}
          {variable.name}
          {"}}"}.
        </p>
      ) : (
        <>
          <div className="relative rounded-control border border-line bg-subtle/40">
            <pre className="max-h-160 overflow-auto whitespace-pre-wrap break-all px-10 py-8 pr-32 font-mono text-caption text-primary">
              {shown.length > PREVIEW_CHARS ? `${shown.slice(0, PREVIEW_CHARS)}…` : shown || " "}
            </pre>
            <button
              type="button"
              onClick={() => void copyValue()}
              aria-label={`Copy ${variable.name} variable value`}
              title={`Copy ${variable.name} variable value`}
              className={cn(
                "absolute top-6 flex size-24 items-center justify-center rounded text-secondary hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action",
                variable.secret ? "right-32" : "right-6",
              )}
            >
              {copied ? (
                <Check aria-hidden="true" className="size-13 text-[#047857]" />
              ) : (
                <Copy aria-hidden="true" className="size-13" />
              )}
            </button>
            <span className="sr-only" role="status" aria-live="polite">
              {copied ? "Variable value copied" : ""}
            </span>
            {variable.secret && (
              <button
                type="button"
                onClick={() => setRevealed((v) => !v)}
                title={revealed ? "Hide value" : "Reveal value"}
                className="absolute right-6 top-6 flex size-20 items-center justify-center rounded text-secondary hover:text-primary"
              >
                {revealed ? <EyeOff className="size-13" /> : <Eye className="size-13" />}
              </button>
            )}
          </div>
          <span className="flex items-center gap-6 text-caption text-secondary">
            {variable.secret && <Lock className="size-11 text-[#b45309]" />}
            {variable.sourceLabel}
          </span>
          {exactUpdatedAt && variable.updatedAt !== undefined && (
            <Tooltip>
              <TooltipTrigger
                asChild
                aria-label={`Source last updated ${exactUpdatedAt}`}
                className="w-fit rounded-sm text-eyebrow text-secondary underline decoration-dotted underline-offset-2 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
              >
                <span tabIndex={0}>Source updated {relativeTime(variable.updatedAt)}</span>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                Source last updated {exactUpdatedAt}
              </TooltipContent>
            </Tooltip>
          )}
        </>
      )}
    </div>
  );
}

export interface VariableInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value"> {
  value: string;
  /** Classes for the wrapper; `className` styles the input and must fully describe its box. */
  wrapperClassName?: string;
  /** Suppress variable hover preview cards (e.g. while an external autocomplete dropdown is open). */
  suppressHover?: boolean;
}

/**
 * Text input that highlights `{{variables}}` (red when unset) and previews their value on hover.
 * Without a `VariableProvider` it behaves as a plain input.
 */
export const VariableInput = React.forwardRef<HTMLInputElement, VariableInputProps>(
  function VariableInput(props, ref) {
    const autoId = React.useId();
    const resolve = useVariableResolver();
    const id = props.id ?? autoId;
    const name = props.name ?? id;
    if (!resolve || (props.type && props.type !== "text")) {
      const { wrapperClassName, suppressHover: _suppressHover, ...rest } = props;
      return (
        <div className={cn("relative min-w-0", wrapperClassName)}>
          <input ref={ref} {...rest} id={id} name={name} />
        </div>
      );
    }
    return (
      <HoverCard openDelay={260}>
        <HighlightedInput {...props} id={id} name={name} resolve={resolve} forwardedRef={ref} />
      </HoverCard>
    );
  },
);

const BACKDROP_STYLE: React.CSSProperties = {
  color: "transparent",
  borderColor: "transparent",
  boxShadow: "none",
  pointerEvents: "none",
  position: "absolute",
  inset: 0,
  overflow: "hidden",
  whiteSpace: "pre",
  display: "flex",
  alignItems: "center",
};

const VAR_CHIP_BASE = "inline-block rounded-[4px] py-[2px] leading-[1.35]";
const VAR_CHIP_SET =
  "bg-[color-mix(in_srgb,#2563eb_12%,var(--color-canvas,#ffffff))] shadow-[inset_0_0_0_1px_color-mix(in_srgb,#2563eb_28%,transparent)]";
const VAR_CHIP_DYNAMIC =
  "bg-[color-mix(in_srgb,#7c3aed_12%,var(--color-canvas,#ffffff))] shadow-[inset_0_0_0_1px_color-mix(in_srgb,#7c3aed_28%,transparent)]";
const VAR_CHIP_MISSING =
  "bg-[color-mix(in_srgb,#dc2626_12%,var(--color-canvas,#ffffff))] shadow-[inset_0_0_0_1px_color-mix(in_srgb,#dc2626_32%,transparent)]";

function HighlightedInput({
  value,
  className,
  wrapperClassName,
  suppressHover = false,
  resolve,
  forwardedRef,
  onScroll,
  onPointerMove,
  onPointerLeave,
  onKeyDown,
  ...rest
}: VariableInputProps & {
  resolve: VariableResolver;
  forwardedRef: React.ForwardedRef<HTMLInputElement>;
}) {
  const { show, hide, close } = useHoverCard();
  const availableVariables = useVariableList();
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [acQuery, setAcQuery] = React.useState<{ start: number; query: string } | null>(null);
  const [acIndex, setAcIndex] = React.useState(0);

  const acMatches = React.useMemo(() => {
    if (!acQuery || availableVariables.length === 0) return [];
    const q = acQuery.query.toLowerCase();
    return availableVariables
      .filter((item) => !q || item.name.toLowerCase().includes(q))
      .slice(0, 8);
  }, [acQuery, availableVariables]);

  const detectTrigger = React.useCallback((el: HTMLInputElement | null) => {
    if (!el) return setAcQuery(null);
    const pos = el.selectionStart ?? el.value.length;
    const before = el.value.slice(0, pos);
    const openIdx = before.lastIndexOf("{{");
    if (openIdx === -1) return setAcQuery(null);
    const afterOpen = before.slice(openIdx + 2);
    if (afterOpen.includes("}}") || /\s/.test(afterOpen)) return setAcQuery(null);
    setAcQuery({ start: openIdx, query: afterOpen });
    setAcIndex(0);
  }, []);

  const insertVariable = React.useCallback(
    (varName: string) => {
      const el = inputRef.current;
      if (!el || !acQuery) return;
      const pos = el.selectionStart ?? el.value.length;
      const nextValue = el.value.slice(0, acQuery.start) + `{{${varName}}}` + el.value.slice(pos);
      const nativeSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      nativeSetter?.call(el, nextValue);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      const nextPos = acQuery.start + varName.length + 4;
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      });
      setAcQuery(null);
    },
    [acQuery],
  );
  const overlayRef = React.useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = React.useState<string | null>(null);
  const tokens = React.useMemo(() => variableTokens(value), [value]);

  const setRefs = (el: HTMLInputElement | null) => {
    inputRef.current = el;
    if (typeof forwardedRef === "function") forwardedRef(el);
    else if (forwardedRef) forwardedRef.current = el;
  };

  const sync = React.useCallback(() => {
    if (overlayRef.current && inputRef.current) {
      overlayRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  }, []);
  React.useLayoutEffect(sync, [value, sync]);
  React.useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const onSelect = () => requestAnimationFrame(sync);
    el.addEventListener("scroll", sync);
    el.addEventListener("keyup", onSelect);
    el.addEventListener("select", onSelect);
    el.addEventListener("pointerup", onSelect);
    return () => {
      el.removeEventListener("scroll", sync);
      el.removeEventListener("keyup", onSelect);
      el.removeEventListener("select", onSelect);
      el.removeEventListener("pointerup", onSelect);
    };
  }, [sync]);

  React.useEffect(() => {
    if (suppressHover) close();
  }, [suppressHover, close]);

  const hitTest = (e: React.PointerEvent<HTMLInputElement>) => {
    onPointerMove?.(e);
    if (suppressHover) return;
    const spans = overlayRef.current?.querySelectorAll<HTMLElement>("[data-var]") ?? [];
    for (const span of spans) {
      const r = span.getBoundingClientRect();
      if (
        e.clientX >= r.left &&
        e.clientX <= r.right &&
        e.clientY >= r.top - 2 &&
        e.clientY <= r.bottom + 2
      ) {
        const name = span.dataset.var!;
        if (hovered !== name) setHovered(name);
        show(r);
        return;
      }
    }
    if (hovered) {
      setHovered(null);
      hide();
    }
  };

  return (
    <div className={cn("relative min-w-0", wrapperClassName)}>
      <div
        ref={overlayRef}
        aria-hidden
        className={cn(className, "pointer-events-none select-none z-0")}
        style={BACKDROP_STYLE}
      >
        <span className="shrink-0">
          {tokens.map((token, i) => {
            if (token.kind === "text") return <span key={i}>{token.text}</span>;
            const resolved = resolve(token.name);
            const dynamic = resolved.source === "dynamic";
            const missing = resolved.value === null;
            return (
              <span
                key={i}
                data-var={token.name}
                className={cn(
                  VAR_CHIP_BASE,
                  missing ? VAR_CHIP_MISSING : dynamic ? VAR_CHIP_DYNAMIC : VAR_CHIP_SET,
                )}
              >
                {token.text}
              </span>
            );
          })}{" "}
        </span>
      </div>
      <input
        {...rest}
        ref={setRefs}
        value={value}
        className={cn(className, "relative z-[1] !bg-transparent")}
        onScroll={(e) => {
          sync();
          onScroll?.(e);
        }}
        onPointerMove={hitTest}
        onPointerLeave={(e) => {
          onPointerLeave?.(e);
          hide();
        }}
        onChange={(e) => {
          rest.onChange?.(e);
          detectTrigger(e.currentTarget);
        }}
        onBlur={(e) => {
          rest.onBlur?.(e);
          window.setTimeout(() => setAcQuery(null), 120);
        }}
        onKeyDown={(e) => {
          if (acQuery && acMatches.length > 0) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setAcIndex((i) => (i + 1) % acMatches.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setAcIndex((i) => (i - 1 + acMatches.length) % acMatches.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              const chosen = acMatches[acIndex];
              if (chosen) insertVariable(chosen.name);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setAcQuery(null);
              return;
            }
          }
          if (e.key === "Escape") close();
          onKeyDown?.(e);
        }}
      />
      {acQuery && acMatches.length > 0 && (
        <div
          className="absolute left-0 top-full z-[999] mt-4 w-280 max-w-[90vw] overflow-hidden rounded-lg border border-line bg-canvas p-4 text-primary shadow-xl ring-1 ring-black/10"
          style={{ backgroundColor: "var(--color-canvas, #ffffff)" }}
        >
          {acMatches.map((item, idx) => (
            <div
              key={item.name}
              onMouseDown={(e) => {
                e.preventDefault();
                insertVariable(item.name);
              }}
              onMouseEnter={() => setAcIndex(idx)}
              className={cn(
                "flex cursor-pointer items-center justify-between gap-8 rounded px-8 py-5 text-[11.5px]",
                idx === acIndex ? "bg-action/10 text-action font-medium" : "hover:bg-subtle/70",
              )}
            >
              <span className="truncate font-mono">{item.name}</span>
              <span className="shrink-0 text-[10px] text-secondary">{item.source ?? "var"}</span>
            </div>
          ))}
        </div>
      )}
      <HoverCardContent className="api-client">
        {hovered && <VariablePreview variable={resolve(hovered)} />}
      </HoverCardContent>
    </div>
  );
}
