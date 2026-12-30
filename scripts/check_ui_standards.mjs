// Lightweight guardrail check for Harsha's Precision Neutral Workbench design system.
// Run: bun scripts/check_ui_standards.mjs
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(process.cwd(), "web", "app", "src");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|css)$/.test(entry)) out.push(full);
  }
  return out;
}

const files = walk(ROOT);

// Hard-fail rules (must stay at 0).
const hardChecks = [
  { name: "@tabler/icons-react import", re: /from\s+["']@tabler\/icons-react["']/g },
  { name: "@heroicons/react import", re: /from\s+["']@heroicons\/react/g },
  { name: "@ui-sdk/* import", re: /from\s+["']@ui-sdk\//g },
  { name: "Dead class: rounded-button", re: /\brounded-button\b/g },
  { name: "Dead class: text-on-primary", re: /\btext-on-primary\b/g },
  { name: "Dead class: text-13", re: /\btext-13\b/g },
  { name: "Direct 'sonner' import outside ui/", re: /from\s+["']sonner["']/g, ignore: /components[\\/]ui[\\/]/ },
  { name: "transition-all", re: /\btransition-all\b/g },
  { name: "Sub-11px text-[9..10.5px]", re: /text-\[(?:9|9\.5|10|10\.5)px\]/g },
  { name: "@astryxdesign/* imports", re: /from\s+["']@astryxdesign\//g, ignore: /workspace-files\.ts/ },
  { name: "@stylexjs/* imports", re: /from\s+["']@stylexjs\//g },
  { name: "Gloss/glass classes (glass-card, btn-gloss-*, gloss-specular)", re: /\b(?:glass-card|btn-gloss-[\w-]+|gloss-specular)\b/g },
  { name: "text-[11.5px]", re: /text-\[11\.5px\]/g },
  { name: "rounded-input (7px off-scale)", re: /\brounded-input\b/g },
  { name: "shadow-2xs", re: /\bshadow-2xs\b/g },
  { name: "window.confirm/prompt/alert", re: /\b(?:window\.)?(?:confirm|alert|prompt)\(/g, ignore: /\.test\.ts|openui-library|openui-provider|import-dialog/ },
];

// Advisory migration counters (tracked in docs/building/ui-overhaul-plan.md).
const trackChecks = [
  { name: "backdrop-blur", re: /\bbackdrop-blur\b/g },
  { name: "arbitrary rounded-[...]", re: /\brounded-\[/g },
  { name: "!important", re: /!important\b/g },
  { name: "outline-none", re: /\boutline-none\b/g },
  { name: "violet/purple/indigo classes", re: /\b(?:violet|purple|indigo)-/g },
  { name: "hardcoded hex (#xxx)", re: /#[0-9a-fA-F]{3,8}\b/g },
  { name: "dark: overrides", re: /\bdark:/g },
];

function countMatches(checks) {
  return checks.map((c) => {
    let hits = 0;
    const locations = [];
    for (const file of files) {
      if (c.ignore?.test(file)) continue;
      const text = readFileSync(file, "utf8");
      const m = text.match(c.re);
      if (m?.length) {
        hits += m.length;
        locations.push(`${relative(process.cwd(), file)} (${m.length})`);
      }
    }
    return { ...c, hits, locations };
  });
}

const hard = countMatches(hardChecks);
const tracked = countMatches(trackChecks);

let failed = false;
console.log("=== Hard UI Standard Checks (must be 0) ===");
for (const r of hard) {
  const status = r.hits === 0 ? "PASS" : "FAIL";
  if (r.hits > 0) failed = true;
  console.log(`${status}  ${r.name}: ${r.hits}`);
  if (r.hits > 0) {
    for (const loc of r.locations.slice(0, 10)) console.log(`      - ${loc}`);
  }
}

console.log("\n=== Migration Counters (track downward) ===");
for (const r of tracked) {
  console.log(`INFO  ${r.name}: ${r.hits} hits in ${r.locations.length} files`);
}

if (failed) {
  console.error("\nUI standards check FAILED.");
  process.exit(1);
}
console.log("\nUI standards check PASSED.");
