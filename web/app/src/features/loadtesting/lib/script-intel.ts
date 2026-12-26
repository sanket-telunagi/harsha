import type { ProjectFileView } from "../api";
import { readLoadProfile } from "../k6-options";

export interface ScriptSymbol {
  name: string;
  kind: "function" | "const" | "export";
  detail: string;
}

export interface K6Diagnostic {
  from: number;
  to: number;
  severity: "info" | "warning" | "error";
  message: string;
  /** Future hook for AI-assisted quick fixes. */
  aiFixable?: boolean;
}

/** Extract local functions, constants, and exports for autocomplete & outline. */
export function extractScriptSymbols(source: string): ScriptSymbol[] {
  const seen = new Set<string>();
  const out: ScriptSymbol[] = [];

  const push = (name: string, kind: ScriptSymbol["kind"], detail: string) => {
    if (!name || seen.has(name) || name.length < 2) return;
    seen.add(name);
    out.push({ name, kind, detail });
  };

  for (const m of source.matchAll(
    /\bexport\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/g,
  )) {
    push(m[1]!, "export", `export function ${m[1]}(${m[2]?.trim() ?? ""})`);
  }
  for (const m of source.matchAll(
    /(?<!export\s+)\b(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/g,
  )) {
    push(m[1]!, "function", `function ${m[1]}(${m[2]?.trim() ?? ""})`);
  }
  for (const m of source.matchAll(/\b(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=/g)) {
    push(m[1]!, "const", `variable ${m[1]}`);
  }
  return out;
}

/** Resolve a relative import/open path from the current file path inside a project. */
export function resolveRelativeProjectPath(currentPath: string, relativeRef: string): string {
  const cleanRef = relativeRef.replace(/\\/g, "/");
  if (!cleanRef.startsWith(".")) return cleanRef.replace(/^\/+/, "");
  const baseParts = currentPath.split("/").slice(0, -1);
  for (const part of cleanRef.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") baseParts.pop();
    else baseParts.push(part);
  }
  return baseParts.join("/");
}

/** Build relative `./...` suggestion paths from a script location to every other project file. */
export function relativePathSuggestions(currentPath: string, files: ProjectFileView[]): string[] {
  const fromParts = currentPath.split("/").slice(0, -1);
  return files
    .filter((f) => f.path !== currentPath)
    .map((f) => {
      const toParts = f.path.split("/");
      let shared = 0;
      while (
        shared < fromParts.length &&
        shared < toParts.length - 1 &&
        fromParts[shared] === toParts[shared]
      ) {
        shared++;
      }
      const ups = fromParts.length - shared;
      const prefix = ups === 0 ? "./" : "../".repeat(ups);
      return prefix + toParts.slice(shared).join("/");
    })
    .sort();
}

/** Lightweight static diagnostics for k6 scenario scripts. */
export function analyzeK6Script(
  source: string,
  options: {
    currentPath: string;
    isScenario: boolean;
    envKeys: Set<string>;
    projectFiles: ProjectFileView[];
  },
): K6Diagnostic[] {
  const diagnostics: K6Diagnostic[] = [];
  const filePathSet = new Set(options.projectFiles.map((f) => f.path));

  // 1. Warn on __ENV.FOO not present in active environment (when an environment is selected).
  if (options.envKeys.size > 0) {
    for (const match of source.matchAll(/__ENV\.([A-Za-z_][A-Za-z0-9_]*)/g)) {
      const key = match[1]!;
      if (!options.envKeys.has(key) && match.index !== undefined) {
        diagnostics.push({
          from: match.index + 6,
          to: match.index + 6 + key.length,
          severity: "warning",
          message: `Environment variable "${key}" is not defined in the active environment.`,
          aiFixable: false,
        });
      }
    }
  }

  // 2. Warn on open("./...") pointing at a file missing from the project.
  for (const match of source.matchAll(/\bopen\(\s*["'](\.[^"']+)["']/g)) {
    const ref = match[1]!;
    const resolved = resolveRelativeProjectPath(options.currentPath, ref);
    if (!filePathSet.has(resolved) && match.index !== undefined) {
      const start = match.index + match[0].indexOf(ref);
      diagnostics.push({
        from: start,
        to: start + ref.length,
        severity: "warning",
        message: `File "${resolved}" was not found in this project.`,
      });
    }
  }

  // 3. Warn on relative imports missing from the project.
  for (const match of source.matchAll(/\bfrom\s+["'](\.[^"']+)["']/g)) {
    const ref = match[1]!;
    const resolved = resolveRelativeProjectPath(options.currentPath, ref);
    const exists =
      filePathSet.has(resolved) ||
      filePathSet.has(`${resolved}.js`) ||
      filePathSet.has(`${resolved}.mjs`) ||
      filePathSet.has(`${resolved}.ts`);
    if (!exists && match.index !== undefined) {
      const start = match.index + match[0].indexOf(ref);
      diagnostics.push({
        from: start,
        to: start + ref.length,
        severity: "warning",
        message: `Module "${ref}" (${resolved}) was not found in this project.`,
      });
    }
  }

  // 4. Lightweight JS syntax check (unmatched brackets / unclosed strings / comments).
  const syntaxIssue = checkJsSyntax(source);
  if (syntaxIssue) {
    diagnostics.push(syntaxIssue);
  }

  // 5. Scenario-level best-practice & k6 structure checks.
  if (options.isScenario && source.trim().length > 0) {
    if (!/\bexport\s+default\b/.test(source)) {
      diagnostics.push({
        from: 0,
        to: Math.min(source.length, 20),
        severity: "error",
        message: "k6 scenarios require an `export default function () { ... }` entrypoint.",
        aiFixable: true,
      });
    }

    const optMatches = [...source.matchAll(/\bexport\s+(?:const|let|var)\s+options\b/g)];
    if (optMatches.length > 1 && optMatches[1]?.index !== undefined) {
      diagnostics.push({
        from: optMatches[1].index,
        to: optMatches[1].index + optMatches[1][0].length,
        severity: "error",
        message: "Duplicate `export const options` declaration.",
      });
    }

    for (const m of source.matchAll(/\bduration\s*:\s*["']([^"']+)["']/g)) {
      const val = m[1]!;
      if (!/^\d+(\.\d+)?(ms|s|m|h|d)$/.test(val.trim()) && m.index !== undefined) {
        const start = m.index + m[0].indexOf(val);
        diagnostics.push({
          from: start,
          to: start + val.length,
          severity: "error",
          message: `Invalid k6 duration "${val}". Use units like "30s", "5m", or "1h".`,
        });
      }
    }

    const profile = readLoadProfile(source);
    if (profile.source === "default") {
      diagnostics.push({
        from: 0,
        to: Math.min(source.length, 20),
        severity: "info",
        message:
          "No vus, duration, stages, or scenarios found. k6 will run 1 iteration unless overridden by a cap.",
        aiFixable: true,
      });
    }
    if (profile.durationSeconds >= 3600 && !/discardResponseBodies\s*:\s*true/.test(source)) {
      const optIdx = source.indexOf("options");
      const from = optIdx >= 0 ? optIdx : 0;
      diagnostics.push({
        from,
        to: Math.min(source.length, from + 7),
        severity: "info",
        message:
          "Long run (≥1h): consider setting `discardResponseBodies: true` in options to avoid high k6 memory usage.",
        aiFixable: true,
      });
    }
  }

  return diagnostics;
}

/** Fast single-pass JS bracket/string/comment checker (zero external dependencies). */
function checkJsSyntax(source: string): K6Diagnostic | null {
  const stack: Array<{ ch: string; pos: number }> = [];
  const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  let i = 0;
  const n = source.length;

  while (i < n) {
    const ch = source[i]!;
    const next = source[i + 1];

    // Line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    // Block comment
    if (ch === "/" && next === "*") {
      const start = i;
      i += 2;
      while (i < n - 1 && !(source[i] === "*" && source[i + 1] === "/")) i++;
      if (i >= n - 1) {
        return {
          from: start,
          to: Math.min(n, start + 2),
          severity: "error",
          message: "Unclosed block comment `/*`.",
        };
      }
      i += 2;
      continue;
    }
    // String or template literal
    if (ch === '"' || ch === "'" || ch === "`") {
      const start = i;
      const quote = ch;
      i++;
      while (i < n) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i++;
          break;
        }
        if (quote !== "`" && source[i] === "\n") {
          return {
            from: start,
            to: i,
            severity: "error",
            message: `Unclosed string literal (${quote}).`,
          };
        }
        i++;
      }
      if (i > n || (i === n && source[n - 1] !== quote)) {
        return {
          from: start,
          to: Math.min(n, start + 1),
          severity: "error",
          message: `Unclosed string literal (${quote}).`,
        };
      }
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      stack.push({ ch, pos: i });
    } else if (ch === ")" || ch === "]" || ch === "}") {
      const top = stack.pop();
      if (!top || top.ch !== pairs[ch]) {
        return {
          from: i,
          to: Math.min(n, i + 1),
          severity: "error",
          message: `Unexpected closing bracket \`${ch}\`.`,
        };
      }
    }
    i++;
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1]!;
    return {
      from: unclosed.pos,
      to: Math.min(n, unclosed.pos + 1),
      severity: "error",
      message: `Unclosed bracket \`${unclosed.ch}\`.`,
    };
  }
  return null;
}
