export interface LoadProfile {
  vus: number;
  durationSeconds: number;
  source: "stages" | "scenarios" | "options" | "default";
  summary: string;
}

const UNIT_SECONDS: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 };

export function parseK6Duration(raw: string): number | null {
  const text = raw.trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)];
  if (parts.length === 0 || parts.map((p) => p[0]).join("") !== text) return null;
  return parts.reduce(
    (total, [, n, unit]) => total + Number(n) * (UNIT_SECONDS[unit ?? "s"] ?? 0),
    0,
  );
}

export function formatSeconds(total: number): string {
  if (!Number.isFinite(total) || total <= 0) return "0s";
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.round(total % 60);
  return [h ? `${h}h` : "", m ? `${m}m` : "", s || (!h && !m) ? `${s}s` : ""].join("");
}

function block(script: string, key: string, open: "[" | "{"): string | null {
  const close = open === "[" ? "]" : "}";
  const match = new RegExp(`\\b${key}\\s*:\\s*\\${open}`).exec(script);
  if (!match) return null;
  let depth = 0;
  for (let i = match.index + match[0].length - 1; i < script.length; i++) {
    const char = script[i];
    if (char === open) depth++;
    else if (char === close && --depth === 0) return script.slice(match.index + match[0].length, i);
  }
  return null;
}

const durationsIn = (text: string, key: string) =>
  [...text.matchAll(new RegExp(`\\b${key}\\s*:\\s*["'\`]([^"'\`]+)["'\`]`, "g"))]
    .map((m) => parseK6Duration(m[1] ?? ""))
    .filter((n): n is number => n !== null);

const numbersIn = (text: string, key: string) =>
  [...text.matchAll(new RegExp(`\\b${key}\\s*:\\s*(\\d+)`, "g"))].map((m) => Number(m[1]));

/**
 * Best-effort read of a script's `options` so the declared VUs and duration
 * (runner limits and the hard stop) match what k6 will actually do.
 */
export function readLoadProfile(script: string): LoadProfile {
  const stages = block(script, "stages", "[");
  if (stages) {
    const durations = durationsIn(stages, "duration");
    const targets = numbersIn(stages, "target");
    const total = durations.reduce((a, b) => a + b, 0);
    const peak = Math.max(1, ...targets);
    if (total > 0) {
      return {
        vus: peak,
        durationSeconds: Math.ceil(total),
        source: "stages",
        summary: `${durations.length} stages, peak ${peak} VUs over ${formatSeconds(total)}`,
      };
    }
  }

  const scenarios = block(script, "scenarios", "{");
  if (scenarios) {
    const starts = durationsIn(scenarios, "startTime");
    const durations = [
      ...durationsIn(scenarios, "duration"),
      ...durationsIn(scenarios, "maxDuration"),
    ];
    const vus = [
      ...numbersIn(scenarios, "vus"),
      ...numbersIn(scenarios, "maxVUs"),
      ...numbersIn(scenarios, "target"),
    ];
    const total = Math.max(0, ...durations) + Math.max(0, ...starts);
    const peak = Math.max(1, ...vus);
    if (total > 0) {
      return {
        vus: peak,
        durationSeconds: Math.ceil(total),
        source: "scenarios",
        summary: `Scenarios, up to ${peak} VUs for about ${formatSeconds(total)}`,
      };
    }
  }

  const options = block(script, "options", "{") ?? "";
  const vus = numbersIn(options, "vus")[0];
  const duration = durationsIn(options, "duration")[0];
  if (vus || duration) {
    const v = vus ?? 1;
    const d = Math.ceil(duration ?? 60);
    return {
      vus: v,
      durationSeconds: d,
      source: "options",
      summary: `${v} VUs for ${formatSeconds(d)}`,
    };
  }

  return {
    vus: 1,
    durationSeconds: 60,
    source: "default",
    summary: "No load options in the script; k6 runs 1 VU once",
  };
}

export function hasRelativeImports(script: string): boolean {
  return /\bfrom\s+["']\.{1,2}\//.test(script) || /\bopen\(/.test(script);
}
