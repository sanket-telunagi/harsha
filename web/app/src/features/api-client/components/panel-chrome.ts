/**
 * Shared chrome for the request/response panes.
 *
 * Both the request editor (left) and the response viewer (right) render the
 * same visual rhythm: a tab strip, a section toolbar, and tabular rows. These
 * constants are the single source for that rhythm so the two panes cannot
 * drift apart. Values are expressed in the api-client spacing scale, where
 * `--spacing` is 1px (see styles.css), so `h-32` is 32px.
 */

/** Tab strip that carries Parameters/Body/... and Body/Headers/... tabs. */
export const PANEL_TAB_BAR_CLASS =
  "flex h-32 min-w-0 shrink-0 items-center justify-between gap-10 overflow-hidden border-b border-line px-10";

/** Section toolbar below a tab strip (Query Parameters, Headers, Timeline...). */
export const SECTION_BAR_CLASS =
  "flex h-28 shrink-0 items-center justify-between gap-8 border-b border-line bg-canvas px-12";

/** Narrower sub-toolbar that sits inside a section (script editor, body type). */
export const SUBTOOLBAR_CLASS =
  "flex h-32 min-w-0 shrink-0 items-center justify-between gap-10 border-b border-line bg-canvas px-12 text-caption";

/** Tab itself: same weight, size, tracking and active treatment on both panes. */
export const PANEL_TAB_CLASS =
  "relative inline-flex h-full shrink-0 cursor-pointer select-none items-center gap-5 whitespace-nowrap px-2 font-sans text-body font-medium leading-none tracking-tight text-secondary outline-none transition-colors duration-150 hover:text-primary data-[active]:font-semibold data-[active]:text-primary focus-visible:outline-2 focus-visible:outline-line-focus";

/** Tab with a longer label plus an optional dot/badge. */
export const PANEL_SCRIPT_TAB_CLASS = `${PANEL_TAB_CLASS} gap-6`;

/** Trailing tab list that is visually separated (Variables). */
export const PANEL_ACCESSORY_TAB_CLASS = `${PANEL_TAB_CLASS} gap-4`;

/** Segmented control tabs (Pretty | Source | Raw). */
export const SEGMENT_TAB_CLASS =
  "relative z-10 inline-flex h-full shrink-0 cursor-pointer select-none items-center justify-center whitespace-nowrap rounded-[4px] px-8 font-sans text-[11px] font-medium leading-none text-secondary outline-none transition-colors duration-150 hover:text-primary data-[active]:font-semibold data-[active]:text-primary focus-visible:outline-2 focus-visible:outline-line-focus";

/** Tab indicator: identical thickness and easing on both panes. */
export const TAB_INDICATOR_CLASS =
  "pointer-events-none absolute -bottom-px left-[var(--active-tab-left)] h-[2px] w-[var(--active-tab-width)] rounded-full bg-primary transition-[left,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none";

/** Header cell of a key/value table. */
export const TABLE_HEADER_CELL_CLASS =
  "flex min-w-0 items-center truncate px-10 py-8 text-[12px]";

/** Body cell of a key/value table. */
export const TABLE_CELL_CLASS = "break-all px-10 py-5";

/** Height of one key/value row, shared by both panes. */
export const TABLE_ROW_CLASS = "h-28 border-b border-line last:border-b-0";