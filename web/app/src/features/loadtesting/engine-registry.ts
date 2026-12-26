import type { FileKind } from "./api";

/**
 * Extensible load-testing script engine & format registry.
 *
 * Today only `k6` is runnable on Tester runners. Future formats (`jmeter`,
 * `locust`, `loadrunner`, etc.) register here so the Explorer, tab strip,
 * editor grammar loader, and Run bar adapt automatically without rewriting UI.
 */
export type ScriptEngineId = "k6" | "jmeter" | "locust" | "loadrunner" | "data" | "generic";

export type EditorSyntax = "javascript" | "typescript" | "json" | "xml" | "python" | "c" | "text";

export interface FormatSpec {
  id: ScriptEngineId;
  label: string;
  shortBadge: string;
  /** Tailwind text color class tuned for subtle light/dark viewing. */
  badgeColor: string;
  /** Extensions matched case-insensitively (with leading dot). */
  extensions: readonly string[];
  syntax: EditorSyntax;
  runnable: boolean;
  /** Engines this format is planned/able to convert to. */
  convertibleTo: readonly ScriptEngineId[];
  /** Shown when a user views a non-runnable format. */
  runHint?: string;
}

export const FORMAT_REGISTRY: readonly FormatSpec[] = [
  {
    id: "k6",
    label: "k6 JavaScript",
    shortBadge: "K6",
    badgeColor: "text-sky-600 dark:text-sky-400",
    extensions: [".js", ".mjs", ".ts"],
    syntax: "javascript",
    runnable: true,
    convertibleTo: ["jmeter", "locust", "loadrunner"],
  },
  {
    id: "jmeter",
    label: "Apache JMeter (.jmx)",
    shortBadge: "JMX",
    badgeColor: "text-orange-600 dark:text-orange-400",
    extensions: [".jmx"],
    syntax: "xml",
    runnable: false,
    convertibleTo: ["k6"],
    runHint: "JMeter execution & conversion to k6 will land next. You can view and edit it here.",
  },
  {
    id: "locust",
    label: "Locust (Python)",
    shortBadge: "LOC",
    badgeColor: "text-teal-600 dark:text-teal-400",
    extensions: [".py"],
    syntax: "python",
    runnable: false,
    convertibleTo: ["k6"],
    runHint: "Locust execution & conversion to k6 will land next. You can view and edit it here.",
  },
  {
    id: "loadrunner",
    label: "LoadRunner (C)",
    shortBadge: "LR",
    badgeColor: "text-amber-600 dark:text-amber-400",
    extensions: [".c", ".h", ".cfg"],
    syntax: "c",
    runnable: false,
    convertibleTo: ["k6"],
    runHint: "LoadRunner C conversion to k6 will land next. You can view and edit it here.",
  },
  {
    id: "data",
    label: "Test Data",
    shortBadge: "DATA",
    badgeColor: "text-emerald-600 dark:text-emerald-400",
    extensions: [".csv", ".tsv", ".json", ".txt"],
    syntax: "text",
    runnable: false,
    convertibleTo: [],
    runHint: "Data files are bundled with your k6 script for open() and SharedArray.",
  },
  {
    id: "generic",
    label: "Text File",
    shortBadge: "TXT",
    badgeColor: "text-secondary",
    extensions: [],
    syntax: "text",
    runnable: false,
    convertibleTo: [],
  },
];

const BY_ID = new Map<ScriptEngineId, FormatSpec>(FORMAT_REGISTRY.map((spec) => [spec.id, spec]));

export function getFormatSpec(id: ScriptEngineId): FormatSpec {
  return BY_ID.get(id) ?? BY_ID.get("generic")!;
}

export function detectSyntaxFromPath(path: string): EditorSyntax {
  const lower = path.toLowerCase();
  if (lower.endsWith(".ts")) return "typescript";
  if (/\.(js|mjs|cjs)$/.test(lower)) return "javascript";
  if (lower.endsWith(".json")) return "json";
  if (/\.(xml|jmx)$/.test(lower)) return "xml";
  if (lower.endsWith(".py")) return "python";
  if (/\.(c|h)$/.test(lower)) return "c";
  return "text";
}

export function detectFormat(path: string, kind: FileKind): FormatSpec {
  const lower = path.toLowerCase();
  if (kind === "module") {
    return {
      ...getFormatSpec("k6"),
      shortBadge: "MOD",
      badgeColor: "text-violet-600 dark:text-violet-400",
      label: "Shared Module",
      runnable: false,
      syntax: detectSyntaxFromPath(lower),
      runHint: "Shared modules are imported by scenarios and uploaded automatically.",
    };
  }
  if (kind === "data") {
    return {
      ...getFormatSpec("data"),
      syntax: detectSyntaxFromPath(lower),
    };
  }
  for (const spec of FORMAT_REGISTRY) {
    if (spec.extensions.some((ext) => lower.endsWith(ext))) {
      return { ...spec, syntax: detectSyntaxFromPath(lower) };
    }
  }
  return getFormatSpec("generic");
}

/** Check whether a backend project currently accepts this filename for upload. */
export function isBackendSupportedExtension(path: string): boolean {
  const lower = path.toLowerCase();
  return /\.(js|mjs|ts|json|csv|tsv|txt)$/.test(lower);
}

/** Guess backend FileKind from an imported filename. */
export function guessFileKind(path: string): FileKind {
  const lower = path.toLowerCase();
  if (/\.(csv|tsv|txt)$/.test(lower)) return "data";
  if (lower.endsWith(".json")) return "data";
  if (/(^|\/)(lib|modules|helpers|utils|shared)\//i.test(lower)) return "module";
  return "scenario";
}

/** Identify future convertible format dropped by the user so we give a helpful hint. */
export function detectPlannedFormat(path: string): FormatSpec | null {
  const lower = path.toLowerCase();
  for (const spec of FORMAT_REGISTRY) {
    if (
      (spec.id === "jmeter" || spec.id === "locust" || spec.id === "loadrunner") &&
      spec.extensions.some((ext) => lower.endsWith(ext))
    ) {
      return spec;
    }
  }
  return null;
}

/** All currently runnable engine IDs (used to filter runner compatibility cleanly). */
export function getRunnableEngines(): readonly FormatSpec[] {
  return FORMAT_REGISTRY.filter((spec) => spec.runnable);
}
