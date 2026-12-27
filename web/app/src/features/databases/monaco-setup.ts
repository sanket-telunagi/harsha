import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import { prettyFormatMarkup } from "@/features/api-client/model";

declare global {
  interface Window {
    MonacoEnvironment?: {
      getWorker(_workerId: string, label: string): Worker;
    };
    monaco?: typeof monaco;
  }
}

// Bind local Monaco instance to window so @monaco-editor/loader detects it synchronously
// and never attempts to fetch fallback assets from cdn.jsdelivr.net
window.monaco = monaco;

// Use relative URLs to node_modules/monaco-editor/esm so Vite dev serves the ESM workers
// directly (avoiding optimizeDeps pre-bundling corruption on `?worker` bare specifiers)
// while Vite production builds still statically analyze and bundle every worker chunk.
const monacoEnv = {
  getWorker(_: unknown, label: string): Worker {
    if (label === "json") {
      return new Worker(
        new URL("../../../../../node_modules/monaco-editor/esm/vs/language/json/json.worker.js", import.meta.url),
        { type: "module" },
      );
    }
    if (label === "css" || label === "scss" || label === "less") {
      return new Worker(
        new URL("../../../../../node_modules/monaco-editor/esm/vs/language/css/css.worker.js", import.meta.url),
        { type: "module" },
      );
    }
    if (label === "html" || label === "handlebars" || label === "razor") {
      return new Worker(
        new URL("../../../../../node_modules/monaco-editor/esm/vs/language/html/html.worker.js", import.meta.url),
        { type: "module" },
      );
    }
    if (label === "typescript" || label === "javascript") {
      return new Worker(
        new URL("../../../../../node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js", import.meta.url),
        { type: "module" },
      );
    }
    return new Worker(
      new URL("../../../../../node_modules/monaco-editor/esm/vs/editor/editor.worker.js", import.meta.url),
      { type: "module" },
    );
  },
};

self.MonacoEnvironment = monacoEnv;
window.MonacoEnvironment = monacoEnv;

// Enable full JS/TS formatting & modern syntax (async/await, optional chaining) for scripts
monaco.typescript.javascriptDefaults.setCompilerOptions({
  target: monaco.typescript.ScriptTarget.ESNext,
  allowNonTsExtensions: true,
  allowJs: true,
  checkJs: false,
});
monaco.typescript.javascriptDefaults.setDiagnosticsOptions({
  noSemanticValidation: true,
  noSyntaxValidation: false,
});
monaco.typescript.javascriptDefaults.setModeConfiguration({
  completionItems: true,
  hovers: true,
  documentSymbols: true,
  definitions: true,
  references: true,
  documentHighlights: true,
  rename: true,
  diagnostics: true,
  documentRangeFormattingEdits: true,
  signatureHelp: true,
  onTypeFormattingEdits: true,
});

// Register document & range formatting for XML (Monaco has no built-in XML formatter)
monaco.languages.registerDocumentFormattingEditProvider("xml", {
  provideDocumentFormattingEdits(model) {
    return [{ range: model.getFullModelRange(), text: prettyFormatMarkup(model.getValue()) }];
  },
});
monaco.languages.registerDocumentRangeFormattingEditProvider("xml", {
  provideDocumentRangeFormattingEdits(model, range) {
    return [{ range, text: prettyFormatMarkup(model.getValueInRange(range)) }];
  },
});

// Define custom themes
export function defineEditorThemes(m: typeof monaco) {
  m.editor.defineTheme("tester-light", {
    base: "vs",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#ffffff",
      "scrollbar.shadow": "#00000000",
      "scrollbarSlider.background": "#11111122",
      "scrollbarSlider.hoverBackground": "#11111140",
      "scrollbarSlider.activeBackground": "#11111155",
    },
  });
  m.editor.defineTheme("tester-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#0e0e0e",
      "scrollbar.shadow": "#00000000",
      "scrollbarSlider.background": "#f2f2f222",
      "scrollbarSlider.hoverBackground": "#f2f2f240",
      "scrollbarSlider.activeBackground": "#f2f2f255",
    },
  });
}

defineEditorThemes(monaco);

// Configure @monaco-editor/react to use local bundled Monaco rather than CDN
loader.config({ monaco });

// Register custom Monarch dialect tokenizers for Couchbase, Postgres, DuckDB, MSSQL, Oracle, and SQLite
import { registerSqlMonarchDialects } from "./sql-monarch-dialects";

registerSqlMonarchDialects(monaco);

import { getActiveSqlDialect } from "./sql-autocomplete";
// Register SQL Document & Range Formatting Providers (powered by sql-formatter)
import { registerSqlDocumentFormattingProviders } from "./sql-formatter-service";

registerSqlDocumentFormattingProviders(monaco, getActiveSqlDialect);

// Register DBeaver / SSMS-style schema-aware SQL autocomplete
import { registerSqlCompletionProvider } from "./sql-autocomplete";

registerSqlCompletionProvider();

export { monaco };
