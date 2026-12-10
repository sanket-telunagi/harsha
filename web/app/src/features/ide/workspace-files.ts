export interface IdeFile {
  id: string;
  path: string;
  name: string;
  content: string;
  savedContent: string;
  lastModified: string;
}

export interface IdeHistoryEntry {
  id: string;
  label: string;
  time: string;
}

export interface IdeProblem {
  filePath: string;
  message: string;
  severity: "error" | "warning" | "info";
  line: number;
  column: number;
}

export interface IdeTerminalLine {
  id: string;
  kind: "command" | "stdout" | "stderr" | "info" | "success";
  text: string;
}

export interface IdeFileMetrics {
  typeLabel: string;
  languageLabel: string;
  lines: number;
  characters: number;
  sizeLabel: string;
  importsCount: number;
  exportsCount: number;
  hooksSummary: string;
}

const STORAGE_KEY = "harsha_ide_workspace_v1";

export const INITIAL_IDE_FILES: IdeFile[] = [
  {
    id: "src/components/Counter.tsx",
    path: "src/components/Counter.tsx",
    name: "Counter.tsx",
    lastModified: "Just now",
    savedContent: `import { useCallback, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";

const containerStyle = {
  display: "flex",
  flexDirection: "column" as const,
  gap: 8,
  padding: 16,
};

const counterStyle = {
  fontSize: 48,
  fontWeight: 700,
  fontVariantNumeric: "tabular-nums",
};

export default function Counter() {
  const [count, setCount] = useState(0);

  const increment = useCallback(() => {
    setCount((prev) => prev + 1);
  }, []);

  const reset = useCallback(() => {
    setCount(0);
  }, []);

  return (
    <div style={containerStyle}>
      <Text type="label">Counter</Text>
      <span style={counterStyle}>{count}</span>
      <Button label="Increment" onClick={increment} />
      <Button label="Reset" variant="secondary" onClick={reset} />
    </div>
  );
}
`,
    content: `import { useCallback, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";

const containerStyle = {
  display: "flex",
  flexDirection: "column" as const,
  gap: 8,
  padding: 16,
};

const counterStyle = {
  fontSize: 48,
  fontWeight: 700,
  fontVariantNumeric: "tabular-nums",
};

export default function Counter() {
  const [count, setCount] = useState(0);

  const increment = useCallback(() => {
    setCount((prev) => prev + 1);
  }, []);

  const reset = useCallback(() => {
    setCount(0);
  }, []);

  return (
    <div style={containerStyle}>
      <Text type="label">Counter</Text>
      <span style={counterStyle}>{count}</span>
      <Button label="Increment" onClick={increment} />
      <Button label="Reset" variant="secondary" onClick={reset} />
    </div>
  );
}
`,
  },
  {
    id: "src/components/Header.tsx",
    path: "src/components/Header.tsx",
    name: "Header.tsx",
    lastModified: "12m ago",
    savedContent: `import { Heading, Text } from "@astryxdesign/core/Text";

export interface HeaderProps {
  title: string;
  subtitle?: string;
}

export function Header({ title, subtitle }: HeaderProps) {
  return (
    <header style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <Heading level={2}>{title}</Heading>
      {subtitle ? <Text color="secondary">{subtitle}</Text> : null}
    </header>
  );
}
`,
    content: `import { Heading, Text } from "@astryxdesign/core/Text";

export interface HeaderProps {
  title: string;
  subtitle?: string;
}

export function Header({ title, subtitle }: HeaderProps) {
  return (
    <header style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <Heading level={2}>{title}</Heading>
      {subtitle ? <Text color="secondary">{subtitle}</Text> : null}
    </header>
  );
}
`,
  },
  {
    id: "src/components/Layout.tsx",
    path: "src/components/Layout.tsx",
    name: "Layout.tsx",
    lastModified: "18m ago",
    savedContent: `import type { ReactNode } from "react";
import { Layout as CoreLayout, LayoutContent } from "@astryxdesign/core/Layout";

export function PageLayout({ children }: { children: ReactNode }) {
  return (
    <CoreLayout
      height="fill"
      content={<LayoutContent padding={6}>{children}</LayoutContent>}
    />
  );
}
`,
    content: `import type { ReactNode } from "react";
import { Layout as CoreLayout, LayoutContent } from "@astryxdesign/core/Layout";

export function PageLayout({ children }: { children: ReactNode }) {
  return (
    <CoreLayout
      height="fill"
      content={<LayoutContent padding={6}>{children}</LayoutContent>}
    />
  );
}
`,
  },
  {
    id: "src/hooks/useTheme.ts",
    path: "src/hooks/useTheme.ts",
    name: "useTheme.ts",
    lastModified: "24m ago",
    savedContent: `import { useEffect, useState } from "react";

export type ColorMode = "light" | "dark";

export function useColorMode(initial: ColorMode = "light") {
  const [mode, setMode] = useState<ColorMode>(initial);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  const toggle = () => setMode((prev) => (prev === "light" ? "dark" : "light"));
  return { mode, setMode, toggle };
}
`,
    content: `import { useEffect, useState } from "react";

export type ColorMode = "light" | "dark";

export function useColorMode(initial: ColorMode = "light") {
  const [mode, setMode] = useState<ColorMode>(initial);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  const toggle = () => setMode((prev) => (prev === "light" ? "dark" : "light"));
  return { mode, setMode, toggle };
}
`,
  },
  {
    id: "src/utils/playground.ts",
    path: "src/utils/playground.ts",
    name: "playground.ts",
    lastModified: "Just now",
    savedContent: `// Click Run (or press Ctrl/Cmd+Enter) to compile and execute this TypeScript file.
interface ServiceMetric {
  service: string;
  p95Ms: number;
  healthy: boolean;
}

const metrics: ServiceMetric[] = [
  { service: "api-gateway", p95Ms: 18, healthy: true },
  { service: "query-engine", p95Ms: 42, healthy: true },
  { service: "tunnel-proxy", p95Ms: 27, healthy: true },
];

function summarize(items: ServiceMetric[]) {
  const avg = items.reduce((sum, item) => sum + item.p95Ms, 0) / items.length;
  return {
    total: items.length,
    healthy: items.filter((item) => item.healthy).length,
    averageP95Ms: Number(avg.toFixed(1)),
  };
}

console.log("Cluster summary:", summarize(metrics));
for (const item of metrics) {
  console.info(\`[OK] \${item.service}: \${item.p95Ms}ms\`);
}
`,
    content: `// Click Run (or press Ctrl/Cmd+Enter) to compile and execute this TypeScript file.
interface ServiceMetric {
  service: string;
  p95Ms: number;
  healthy: boolean;
}

const metrics: ServiceMetric[] = [
  { service: "api-gateway", p95Ms: 18, healthy: true },
  { service: "query-engine", p95Ms: 42, healthy: true },
  { service: "tunnel-proxy", p95Ms: 27, healthy: true },
];

function summarize(items: ServiceMetric[]) {
  const avg = items.reduce((sum, item) => sum + item.p95Ms, 0) / items.length;
  return {
    total: items.length,
    healthy: items.filter((item) => item.healthy).length,
    averageP95Ms: Number(avg.toFixed(1)),
  };
}

console.log("Cluster summary:", summarize(metrics));
for (const item of metrics) {
  console.info(\`[OK] \${item.service}: \${item.p95Ms}ms\`);
}
`,
  },
  {
    id: "src/styles/tokens.ts",
    path: "src/styles/tokens.ts",
    name: "tokens.ts",
    lastModified: "1h ago",
    savedContent: `export const tokens = {
  spacing: {
    xs: 4,
    sm: 8,
    md: 16,
    lg: 24,
  },
  radius: {
    element: 8,
    container: 12,
  },
} as const;
`,
    content: `export const tokens = {
  spacing: {
    xs: 4,
    sm: 8,
    md: 16,
    lg: 24,
  },
  radius: {
    element: 8,
    container: 12,
  },
} as const;
`,
  },
  {
    id: "package.json",
    path: "package.json",
    name: "package.json",
    lastModified: "2h ago",
    savedContent: `{
  "name": "harsha-ide-workspace",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "dependencies": {
    "@astryxdesign/core": "^0.7.21",
    "@astryxdesign/theme-neutral": "^0.7.21",
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  }
}
`,
    content: `{
  "name": "harsha-ide-workspace",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "dependencies": {
    "@astryxdesign/core": "^0.7.21",
    "@astryxdesign/theme-neutral": "^0.7.21",
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  }
}
`,
  },
  {
    id: "tsconfig.json",
    path: "tsconfig.json",
    name: "tsconfig.json",
    lastModified: "2h ago",
    savedContent: `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true
  },
  "include": ["src"]
}
`,
    content: `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true
  },
  "include": ["src"]
}
`,
  },
  {
    id: "README.md",
    path: "README.md",
    name: "README.md",
    lastModified: "Today",
    savedContent: `# Harsha IDE Workspace

Built with **Astryx Design System** (\`shell-nav\` + \`ide\`) and **Monaco Editor**.

## Shortcuts
- \`Ctrl/Cmd + S\`: Save active file
- \`Ctrl/Cmd + Enter\`: Run active JS/TS/JSON file
- \`Ctrl/Cmd + P\` / \`Shift + Ctrl/Cmd + P\`: Command Palette & Quick Open
- \`Ctrl/Cmd + F\`: Find in editor
- \`Ctrl + \`\`: Toggle Terminal panel
`,
    content: `# Harsha IDE Workspace

Built with **Astryx Design System** (\`shell-nav\` + \`ide\`) and **Monaco Editor**.

## Shortcuts
- \`Ctrl/Cmd + S\`: Save active file
- \`Ctrl/Cmd + Enter\`: Run active JS/TS/JSON file
- \`Ctrl/Cmd + P\` / \`Shift + Ctrl/Cmd + P\`: Command Palette & Quick Open
- \`Ctrl/Cmd + F\`: Find in editor
- \`Ctrl + \`\`: Toggle Terminal panel
`,
  },
];

export function loadStoredIdeFiles(): IdeFile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_IDE_FILES.map((f) => ({ ...f }));
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return INITIAL_IDE_FILES.map((f) => ({ ...f }));
    }
    const valid = parsed.filter(
      (item): item is IdeFile =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as IdeFile).path === "string" &&
        typeof (item as IdeFile).content === "string",
    );
    return valid.length > 0 ? valid : INITIAL_IDE_FILES.map((f) => ({ ...f }));
  } catch {
    return INITIAL_IDE_FILES.map((f) => ({ ...f }));
  }
}

export function persistIdeFiles(files: IdeFile[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(files));
  } catch {
    // ignore storage quota errors
  }
}

export function resetStoredIdeFiles(): IdeFile[] {
  const fresh = INITIAL_IDE_FILES.map((f) => ({ ...f }));
  persistIdeFiles(fresh);
  return fresh;
}

export function languageForPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".tsx") || lower.endsWith(".ts")) return "typescript";
  if (lower.endsWith(".jsx") || lower.endsWith(".js") || lower.endsWith(".mjs"))
    return "javascript";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".css") || lower.endsWith(".scss")) return "css";
  if (lower.endsWith(".html")) return "html";
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return "markdown";
  if (lower.endsWith(".sql")) return "sql";
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
  return "plaintext";
}

export function analyzeFileMetrics(file: IdeFile): IdeFileMetrics {
  const lang = languageForPath(file.path);
  const lower = file.path.toLowerCase();
  const typeLabel =
    lower.endsWith(".tsx") || lower.endsWith(".jsx")
      ? "React Component"
      : lower.endsWith(".ts")
        ? "TypeScript Module"
        : lower.endsWith(".js") || lower.endsWith(".mjs")
          ? "JavaScript Module"
          : lower.endsWith(".json")
            ? "JSON Config"
            : lower.endsWith(".md")
              ? "Markdown Document"
              : lower.endsWith(".css")
                ? "Stylesheet"
                : lower.endsWith(".sql")
                  ? "SQL Script"
                  : lower.endsWith(".py")
                    ? "Python Script"
                    : "Text File";

  const languageLabel =
    lang === "typescript"
      ? "TypeScript"
      : lang === "javascript"
        ? "JavaScript"
        : lang === "json"
          ? "JSON"
          : lang === "markdown"
            ? "Markdown"
            : lang === "css"
              ? "CSS"
              : lang === "sql"
                ? "SQL"
                : lang === "python"
                  ? "Python"
                  : "Plain Text";

  const lines = file.content === "" ? 0 : file.content.split(/\r?\n/).length;
  const characters = file.content.length;
  const bytes = new Blob([file.content]).size;
  const sizeLabel = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;

  const importsCount = (file.content.match(/^\s*import\s+/gm) ?? []).length;
  const exportsCount = (
    file.content.match(
      /\bexport\s+(default\s+|async\s+|function\s+|const\s+|class\s+|interface\s+|type\s+|\{)/g,
    ) ?? []
  ).length;
  const hooks = Array.from(new Set(file.content.match(/\buse[A-Z][A-Za-z0-9]*/g) ?? []));

  return {
    typeLabel,
    languageLabel,
    lines,
    characters,
    sizeLabel,
    importsCount,
    exportsCount,
    hooksSummary: hooks.length > 0 ? hooks.join(", ") : "None",
  };
}

export function normalizeWorkspacePath(raw: string): string {
  return raw
    .trim()
    .replaceAll("\\", "/")
    .replace(/^\/+/, "")
    .replace(/\/{2,}/g, "/");
}
