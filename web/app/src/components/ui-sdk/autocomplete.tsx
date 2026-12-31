import { Popover as BasePopover } from "@base-ui/react/popover";
import * as React from "react";
import { cn } from "@/lib/utils";

export type AutocompleteReason =
  | "input-change"
  | "clear-press"
  | "item-press"
  | "trigger-focus"
  | "trigger-press"
  | "escape-key"
  | "outside-press";

export interface AutocompleteChangeDetails {
  reason: AutocompleteReason;
  cancel: () => void;
}

export interface UiSdkAutocompleteProps {
  value?: string;
  defaultValue?: string;
  open?: boolean;
  defaultOpen?: boolean;
  openOnFocus?: boolean;
  filter?: false | "contains" | ((value: string, query: string) => boolean);
  onOpenChange?: (open: boolean, details: AutocompleteChangeDetails) => void;
  onValueChange?: (value: string, details: AutocompleteChangeDetails) => void;
  onSubmit?: (value: string, details: { event?: React.SyntheticEvent | Event }) => void;
  children?: React.ReactNode;
}

interface AutocompleteCtx {
  value: string;
  open: boolean;
  filter: false | "contains" | ((value: string, query: string) => boolean);
  openOnFocus: boolean;
  highlightedId: string | null;
  setHighlightedId: (id: string | null) => void;
  requestOpen: (next: boolean, reason: AutocompleteReason) => void;
  requestValue: (next: string, reason: AutocompleteReason) => void;
  submit: (event?: React.SyntheticEvent | Event) => void;
  listRef: React.RefObject<HTMLDivElement | null>;
}

const AutocompleteContext = React.createContext<AutocompleteCtx | null>(null);
const ItemTextContext = React.createContext<{ label: string; query: string }>({
  label: "",
  query: "",
});

function useAutocomplete() {
  const ctx = React.useContext(AutocompleteContext);
  if (!ctx) throw new Error("UiSdkAutocomplete subcomponents must be inside <UiSdkAutocomplete>");
  return ctx;
}

function makeDetails(reason: AutocompleteReason) {
  let cancelled = false;
  return {
    details: {
      reason,
      cancel: () => {
        cancelled = true;
      },
    },
    isCancelled: () => cancelled,
  };
}

function matchesFilter(
  filter: UiSdkAutocompleteProps["filter"],
  query: string,
  label: string,
  keywords?: string[],
): boolean {
  if (!filter || !query.trim()) return true;
  const q = query.trim().toLowerCase();
  if (typeof filter === "function") return filter(label, query);
  if (label.toLowerCase().includes(q)) return true;
  return Boolean(keywords?.some((k) => k.toLowerCase().includes(q)));
}

function renderHighlighted(label: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return label;
  const idx = label.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return label;
  return (
    <>
      {label.slice(0, idx)}
      <mark>{label.slice(idx, idx + q.length)}</mark>
      {label.slice(idx + q.length)}
    </>
  );
}

export function UiSdkAutocomplete({
  value: controlledValue,
  defaultValue = "",
  open: controlledOpen,
  defaultOpen = false,
  openOnFocus = true,
  filter = "contains",
  onOpenChange,
  onValueChange,
  onSubmit,
  children,
}: UiSdkAutocompleteProps) {
  const [innerValue, setInnerValue] = React.useState(defaultValue);
  const [innerOpen, setInnerOpen] = React.useState(defaultOpen);
  const [highlightedId, setHighlightedId] = React.useState<string | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  const value = controlledValue !== undefined ? controlledValue : innerValue;
  const open = controlledOpen !== undefined ? controlledOpen : innerOpen;

  const requestOpen = React.useCallback(
    (next: boolean, reason: AutocompleteReason) => {
      const { details, isCancelled } = makeDetails(reason);
      onOpenChange?.(next, details);
      if (isCancelled()) return;
      if (controlledOpen === undefined) setInnerOpen(next);
      if (!next) setHighlightedId(null);
    },
    [controlledOpen, onOpenChange],
  );

  const requestValue = React.useCallback(
    (next: string, reason: AutocompleteReason) => {
      const { details, isCancelled } = makeDetails(reason);
      onValueChange?.(next, details);
      if (isCancelled()) return;
      if (controlledValue === undefined) setInnerValue(next);
    },
    [controlledValue, onValueChange],
  );

  const submit = React.useCallback(
    (event?: React.SyntheticEvent | Event) => {
      onSubmit?.(value, { event });
    },
    [onSubmit, value],
  );

  const ctx = React.useMemo<AutocompleteCtx>(
    () => ({
      value,
      open,
      filter,
      openOnFocus,
      highlightedId,
      setHighlightedId,
      requestOpen,
      requestValue,
      submit,
      listRef,
    }),
    [value, open, filter, openOnFocus, highlightedId, requestOpen, requestValue, submit],
  );

  return (
    <AutocompleteContext.Provider value={ctx}>
      <BasePopover.Root
        open={open}
        onOpenChange={(nextOpen) => {
          requestOpen(nextOpen, nextOpen ? "trigger-press" : "outside-press");
        }}
      >
        {children}
      </BasePopover.Root>
    </AutocompleteContext.Provider>
  );
}

export function UiSdkAutocompleteInput({
  className,
  render,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "children"> & {
  render?: React.ReactElement;
}) {
  const ctx = useAutocomplete();

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    ctx.requestValue(e.target.value, "input-change");
    if (!ctx.open) ctx.requestOpen(true, "input-change");
  };

  const handleFocus = () => {
    if (ctx.openOnFocus && !ctx.open) ctx.requestOpen(true, "trigger-focus");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && ctx.open) {
      e.preventDefault();
      ctx.requestOpen(false, "escape-key");
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = Array.from(
        ctx.listRef.current?.querySelectorAll<HTMLElement>(
          '[data-slot="autocomplete-item"]:not([hidden]):not([data-disabled])',
        ) ?? [],
      );
      if (!ctx.open && items.length > 0) {
        ctx.requestOpen(true, "trigger-press");
        return;
      }
      if (items.length === 0) return;
      e.preventDefault();
      const idx = items.findIndex((el) => el.dataset.acId === ctx.highlightedId);
      const next =
        e.key === "ArrowDown"
          ? idx >= 0
            ? (idx + 1) % items.length
            : 0
          : idx >= 0
            ? (idx - 1 + items.length) % items.length
            : items.length - 1;
      const target = items[next];
      if (target) {
        ctx.setHighlightedId(target.dataset.acId ?? null);
        target.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    if (e.key === "Enter") {
      if (ctx.open && ctx.highlightedId) {
        const active = ctx.listRef.current?.querySelector<HTMLElement>(
          `[data-slot="autocomplete-item"][data-ac-id="${CSS.escape(ctx.highlightedId)}"]`,
        );
        if (active) {
          e.preventDefault();
          active.click();
          return;
        }
      }
      ctx.submit(e);
    }
  };

  if (render && React.isValidElement(render)) {
    const rProps = (render.props ?? {}) as Record<string, unknown>;
    return React.cloneElement(render as React.ReactElement<Record<string, unknown>>, {
      ...props,
      ...rProps,
      className: cn(rProps.className as string | undefined, className),
      value: ctx.value,
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        (rProps.onChange as ((e: React.ChangeEvent<HTMLInputElement>) => void) | undefined)?.(e);
        handleChange(e);
      },
      onFocus: (e: React.FocusEvent<HTMLInputElement>) => {
        (rProps.onFocus as ((e: React.FocusEvent<HTMLInputElement>) => void) | undefined)?.(e);
        handleFocus();
      },
      onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
        (rProps.onKeyDown as ((e: React.KeyboardEvent<HTMLInputElement>) => void) | undefined)?.(e);
        if (!e.defaultPrevented) handleKeyDown(e);
      },
    });
  }

  return (
    <input
      {...props}
      value={ctx.value}
      onChange={handleChange}
      onFocus={handleFocus}
      onKeyDown={handleKeyDown}
      className={className}
    />
  );
}

export function UiSdkAutocompleteTrigger({
  className,
  onClick,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const ctx = useAutocomplete();
  return (
    <button
      type="button"
      aria-expanded={ctx.open}
      aria-haspopup="listbox"
      onClick={(e) => {
        onClick?.(e);
        ctx.requestOpen(!ctx.open, "trigger-press");
      }}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-secondary outline-none transition-colors hover:bg-subtle hover:text-primary disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}

export function UiSdkAutocompleteClear({
  className,
  onClick,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const ctx = useAutocomplete();
  if (!ctx.value) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        onClick?.(e);
        ctx.requestValue("", "clear-press");
      }}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-secondary outline-none transition-colors hover:bg-subtle hover:text-primary disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}

export interface UiSdkAutocompleteContentProps extends React.HTMLAttributes<HTMLDivElement> {
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  alignOffset?: number;
  collisionPadding?: number;
  arrowPadding?: number;
  anchor?: HTMLElement | null;
  keepMounted?: boolean;
  container?: HTMLElement | null;
}

export function UiSdkAutocompleteContent({
  className,
  align = "start",
  side = "bottom",
  sideOffset = 6,
  alignOffset = 0,
  collisionPadding = 8,
  anchor,
  container,
  children,
  ...props
}: UiSdkAutocompleteContentProps) {
  return (
    <BasePopover.Portal container={container}>
      <BasePopover.Positioner
        anchor={anchor ?? undefined}
        align={align}
        side={side}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className="z-[9999] outline-none"
      >
        <BasePopover.Popup
          initialFocus={false}
          finalFocus={false}
          className={cn(
            "flex flex-col overflow-hidden rounded-lg border border-line bg-popover text-popover-foreground shadow-lg outline-none",
            "min-w-[min(calc(100vw-24px),320px)] w-[max(var(--anchor-width,320px),320px)] max-w-[min(calc(100vw-24px),640px)]",
            "max-h-[min(var(--available-height,360px),360px)]",
            "transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] origin-[var(--transform-origin)] will-change-[transform,opacity] data-[starting-style]:opacity-0 data-[starting-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:scale-[0.97] data-[ending-style]:duration-100 data-[ending-style]:ease-in motion-reduce:transition-none",
            className,
          )}
          {...props}
        >
          {children}
        </BasePopover.Popup>
      </BasePopover.Positioner>
    </BasePopover.Portal>
  );
}

export function UiSdkAutocompleteList({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const ctx = useAutocomplete();
  return (
    <div
      ref={ctx.listRef}
      role="listbox"
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden p-6 [scrollbar-width:thin]",
        className,
      )}
      {...props}
    />
  );
}

export function UiSdkAutocompleteGroup({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div role="group" className={cn("flex flex-col gap-2", className)} {...props} />;
}

export function UiSdkAutocompleteGroupLabel({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-8 px-8 py-4 text-eyebrow uppercase tracking-[0.06em] text-secondary",
        className,
      )}
      {...props}
    />
  );
}

export interface UiSdkAutocompleteItemProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
  label?: string;
  keywords?: string[];
  disabled?: boolean;
  index?: number;
}

export function UiSdkAutocompleteItem({
  value,
  label,
  keywords,
  disabled,
  className,
  children,
  onClick,
  ...props
}: UiSdkAutocompleteItemProps) {
  const ctx = useAutocomplete();
  const displayLabel = label ?? value;
  const visible = matchesFilter(ctx.filter, ctx.value, displayLabel, keywords);
  const highlighted = ctx.highlightedId === value;

  return (
    <ItemTextContext.Provider value={{ label: displayLabel, query: ctx.filter ? ctx.value : "" }}>
      <div
        role="option"
        aria-selected={highlighted}
        data-slot="autocomplete-item"
        data-ac-id={value}
        data-highlighted={highlighted ? "" : undefined}
        data-disabled={disabled ? "" : undefined}
        hidden={!visible}
        onMouseEnter={() => !disabled && ctx.setHighlightedId(value)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          if (disabled) return;
          onClick?.(e);
          ctx.requestValue(displayLabel, "item-press");
          ctx.requestOpen(false, "item-press");
        }}
        className={cn(
          "group/item flex w-full min-w-0 cursor-pointer select-none items-center gap-8 overflow-hidden rounded-md px-8 py-6 text-left text-[12px] outline-none transition-colors",
          "text-primary focus:bg-accent focus:text-accent-foreground data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
          "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </ItemTextContext.Provider>
  );
}

export function UiSdkAutocompleteItemText({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) {
  const { label, query } = React.useContext(ItemTextContext);
  return (
    <span
      className={cn(
        "[&_mark]:rounded-[2px] [&_mark]:bg-subtle [&_mark]:px-1 [&_mark]:font-semibold [&_mark]:text-primary",
        className,
      )}
      {...props}
    >
      {renderHighlighted(label, query)}
    </span>
  );
}

export function UiSdkAutocompleteSeparator({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("my-4 h-px bg-line", className)} {...props} />;
}

export function UiSdkAutocompleteEmpty({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const ctx = useAutocomplete();
  if (ctx.value.trim().length === 0) return null;
  return (
    <div
      className={cn("hidden px-12 py-16 text-center text-caption text-secondary", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export const UiSdkAutocompleteArrow = () => null;
export const UiSdkAutocompleteItemIcon = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) => (
  <span className={cn("inline-flex shrink-0", className)} {...props} />
);
export const UiSdkAutocompleteLabel = ({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) => (
  // biome-ignore lint/a11y/noLabelWithoutControl: wrapper label
  <label className={cn("text-label text-secondary", className)} {...props} />
);
export const UiSdkAutocompleteStatus = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div role="status" className={cn("sr-only", className)} {...props} />
);
export function createAutocompleteController() {
  return {};
}
