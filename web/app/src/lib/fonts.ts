/**
 * JetBrains Mono font stack (Default mono font across all editors and data viewers).
 */
export const JETBRAINS_MONO_STACK =
  'var(--user-font-mono, "JetBrains Mono Variable", "JetBrains Mono", "Geist Mono Variable", "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace)';

export const DEFAULT_MONO_STACK = JETBRAINS_MONO_STACK;

/**
 * Backward-compatible alias matching existing imports across database tables,
 * JSON tree viewers, cell detail panels, and SQL editors.
 */
export const GEIST_MONO_STACK = JETBRAINS_MONO_STACK;

/**
 * UI and tabs typography stack.
 */
export const GEIST_SANS_STACK =
  'var(--user-font-sans, "Geist Variable", "Geist Sans", "Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif)';

/**
 * Apple SF Mono stack (Xcode, Terminal, Swift Playgrounds).
 */
export const SF_MONO_STACK =
  'var(--user-font-mono, "SF Mono", SFMono-Regular, ui-monospace, Menlo, Monaco, Consolas, "Liberation Mono", monospace)';

/**
 * Apple SF Pro stack (macOS & iOS flagship UI interface font).
 */
export const SF_PRO_STACK =
  'var(--user-font-sans, "SF Pro", "SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, system-ui, "Helvetica Neue", Helvetica, Arial, sans-serif)';

/**
 * Apple SF Pro Rounded stack (soft rounded interface typography).
 */
export const SF_PRO_ROUNDED_STACK =
  'var(--user-font-sans, "SF Pro Rounded", ui-rounded, -apple-system, BlinkMacSystemFont, system-ui, "Helvetica Neue", Arial, sans-serif)';

/**
 * Apple SF Compact stack (condensed UI typography).
 */
export const SF_COMPACT_STACK =
  'var(--user-font-sans, "SF Compact Display", "SF Compact Text", "SF Compact", -apple-system, BlinkMacSystemFont, system-ui, sans-serif)';

/**
 * Apple Menlo stack (classic macOS developer monospace).
 */
export const MENLO_STACK =
  'var(--user-font-mono, Menlo, Monaco, "SF Mono", Consolas, "Courier New", monospace)';

/**
 * Apple Monaco stack (historic Macintosh bitmap monospace).
 */
export const MONACO_STACK =
  'var(--user-font-mono, Monaco, Menlo, "SF Mono", Consolas, "Courier New", monospace)';

/**
 * Apple New York stack (companion serif for SF Pro).
 */
export const NEW_YORK_STACK =
  'var(--user-font-sans, "New York", -apple-system-ui-serif, ui-serif, "Iowan Old Style", "Apple Garamond", Charter, Georgia, serif)';

/**
 * Apple Helvetica Neue stack (classic OS X Yosemite & iOS 7).
 */
export const HELVETICA_NEUE_STACK =
  'var(--user-font-sans, "Helvetica Neue", Helvetica, -apple-system, BlinkMacSystemFont, Arial, sans-serif)';

/**
 * Google Sans Code stack (Google's developer monospace for coding and terminals).
 */
export const GOOGLE_SANS_CODE_STACK =
  'var(--user-font-mono, "Google Sans Code", "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)';

/**
 * Atlassian Mono stack (Atlassian's developer monospace for Jira, Confluence, and code blocks).
 */
export const ATLASSIAN_MONO_STACK =
  'var(--user-font-mono, "Atlassian Mono", "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)';

/**
 * Atlassian Sans stack (Atlassian's product interface typography for Jira, Confluence, and Trello).
 */
export const ATLASSIAN_SANS_STACK =
  'var(--user-font-sans, "Atlassian Sans", "Inter Variable", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif)';

/**
 * Fira Code stack (Nikita Prokopov's developer monospace with programming ligatures).
 */
export const FIRA_CODE_STACK =
  'var(--user-font-mono, "Fira Code", "Fira Code Variable", "Fira Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)';

/**
 * Montserrat stack (geometric sans-serif; falls back to Inter when not locally installed).
 */
export const MONTSERRAT_STACK =
  'var(--user-font-sans, "Montserrat Variable", "Montserrat", "Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif)';
