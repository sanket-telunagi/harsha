// Structural guardrail checks for Harsha's shared UI component architecture.
// Visual/theme defaults live in web/ui/src/theme.css and docs/design-system.md —
// update the lists below when intentionally evolving the design system or theme.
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

// Structural hard-fail rules (component reuse & dead code — safe across any theme).
const hardChecks = [
  { name: "@tabler/icons-react import", re: /from\s+["']@tabler\/icons-react["']/g },
  { name: "@heroicons/react import", re: /from\s+["']@heroicons\/react/g },
  { name: "@ui-sdk/* import", re: /from\s+["']@ui-sdk\//g },
  { name: "Dead class: rounded-button", re: /\brounded-button\b/g },
  { name: "Dead class: text-on-primary", re: /\btext-on-primary\b/g },
  { name: "Dead class: text-13", re: /\btext-13\b/g },
  { name: "Direct 'sonner' import outside ui/", re: /from\s+["']sonner["']/g, ignore: /components[\\/]ui[\\/]/ },
  { name: "transition-all", re: /\btransition-all\b/g },
  { name: "@astryxdesign/* imports", re: /from\s+["']@astryxdesign\//g, ignore: /workspace-files\.ts/ },
  { name: "@stylexjs/* imports", re: /from\s+["']@stylexjs\//g },
  { name: "window.confirm/prompt/alert", re: /\b(?:window\.)?(?:confirm|alert|prompt)\(/g, ignore: /\.test\.ts|openui-library|openui-provider|import-dialog/ },
  { name: "Invisible dark-mode contrast (bg-action/bg-primary + text-white)", re: /(?:bg-action|bg-primary)[^"']{0,80}text-white|text-white[^"']{0,80}(?:bg-action|bg-primary)/g },
];

// Advisory theme & migration counters (update when intentionally changing the design system or theme).
const trackChecks = [
  { name: "Raw <select> elements (use Select/AdminSelect)", re: /<select\b/g },
  { name: "Sub-11px text-[9..10.5px]", re: /text-\[(?:9|9\.5|10|10\.5)px\]/g },
  { name: "Gloss/glass classes (glass-card, btn-gloss-*, gloss-specular)", re: /\b(?:glass-card|btn-gloss-[\w-]+|gloss-specular)\b/g },
  { name: "text-[11.5px]", re: /text-\[11\.5px\]/g },
  { name: "rounded-input (7px off-scale)", re: /\brounded-input\b/g },
  { name: "shadow-2xs", re: /\bshadow-2xs\b/g },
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
console.log("=== Structural Hard Checks (must be 0) ===");
for (const r of hard) {
  const status = r.hits === 0 ? "PASS" : "FAIL";
  if (r.hits > 0) failed = true;
  console.log(`${status}  ${r.name}: ${r.hits}`);
  if (r.hits > 0) {
    for (const loc of r.locations.slice(0, 10)) console.log(`      - ${loc}`);
  }
}

console.log("\n=== Theme Defaults & Migration Counters (advisory — adjust when re-theming) ===");
for (const r of tracked) {
  console.log(`INFO  ${r.name}: ${r.hits} hits in ${r.locations.length} files`);
}

if (failed) {
  console.error("\nUI standards check FAILED.");
  process.exit(1);
}

// Strict scoped checks for features/admin (must stay at 0).
const adminFiles = files.filter((f) => f.includes(`${ join("features", "admin") }`));
const adminChecks = [
  { name: "[admin] Raw <select> element", re: /<select\b/g },
  { name: "[admin] Raw <textarea> element", re: /<textarea\b/g },
  { name: "[admin] Legacy ui/toast import", re: /components\/ui\/toast["']/g },
  { name: "[admin] Raw non-radio <input> element", re: /<input\b(?![^>]*type=["']radio["'])/gs },
];
const adminResults = adminChecks.map((c) => {
  let hits = 0;
  const locations = [];
  for (const file of adminFiles) {
    const text = readFileSync(file, "utf8");
    const m = text.match(c.re);
    if (m?.length) {
      hits += m.length;
      locations.push(`${relative(process.cwd(), file)} (${m.length})`);
    }
  }
  return { ...c, hits, locations };
});
console.log("\n=== Admin Console Strict Checks (must be 0) ===");
for (const r of adminResults) {
  const status = r.hits === 0 ? "PASS" : "FAIL";
  if (r.hits > 0) failed = true;
  console.log(`${status}  ${r.name}: ${r.hits}`);
  if (r.hits > 0) {
    for (const loc of r.locations.slice(0, 10)) console.log(`      - ${loc}`);
  }
}
if (failed) {
  console.error("\nAdmin UI standards check FAILED.");
  process.exit(1);
}
console.log("\nUI standards check PASSED.");
