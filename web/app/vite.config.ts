import { fileURLToPath, URL } from "node:url";
import stylex from "@stylexjs/unplugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// Keep in sync with SANDBOX_WORKER_CSP in packages/server/src/server/app.py.
const SANDBOX_WORKER_CSP = "default-src 'none'; script-src 'self' 'unsafe-eval'; worker-src 'none'";

function sandboxWorkerCsp(): Plugin {
  return {
    name: "tester-sandbox-worker-csp",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.includes("script-sandbox.worker")) {
          res.setHeader("Content-Security-Policy", SANDBOX_WORKER_CSP);
        }
        next();
      });
    },
  };
}

function fixStylexWindowsPaths(): Plugin {
  return {
    name: "tester-fix-stylex-windows-paths",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        return html
          .replaceAll("\\@id\\virtual:stylex:runtime", "/@id/virtual:stylex:runtime")
          .replaceAll("\\virtual:stylex.css", "/virtual:stylex.css");
      },
    },
  };
}

function scopedStylexPlugin(): Plugin | Plugin[] {
  const raw = stylex.vite();
  const list = Array.isArray(raw) ? raw : [raw];
  const transformFilter = {
    id: {
      include: /\.(?:[cm]?[jt]sx?|svelte)(?:\?.*)?$/,
      exclude:
        /node_modules[\\/](@tabler|lucide-react|@heroicons|monaco-editor|@duckdb|@sqlite\.org|@scalar|@blocknote|@puckeditor|@react-pdf|@fontsource|@codemirror|@lezer|@tanstack|uplot|yaml)/,
    },
    code: /@stylexjs\/stylex|['"]stylex['"]/,
  };
  const virtualFilter = { id: /virtual:stylex:/ };
  return list.map((plugin) => {
    if (!plugin) return plugin;
    const wrapped: Plugin = { ...plugin };
    if (typeof plugin.transform === "function") {
      wrapped.transform = {
        filter: transformFilter,
        handler: plugin.transform,
      };
    }
    if (typeof plugin.resolveId === "function") {
      wrapped.resolveId = {
        filter: virtualFilter,
        handler: plugin.resolveId,
      };
    }
    if (typeof plugin.load === "function") {
      wrapped.load = {
        filter: virtualFilter,
        handler: plugin.load,
      };
    }
    return wrapped;
  });
}

function scopedTailwindPlugin(): Plugin | Plugin[] {
  const raw = tailwindcss();
  const list = Array.isArray(raw) ? raw : [raw];
  const tailwindFilter = {
    id: { include: /\.css(?:\?.*)?$/ },
    code: /@import\s+['"]tailwindcss|@tailwind|@apply|@source|@theme|@custom-variant|@utility|@variant|@config|@plugin/,
  };
  return list.map((plugin) => {
    if (!plugin || typeof plugin.transform !== "function") return plugin;
    if (
      plugin.name !== "@tailwindcss/vite:generate:build" &&
      plugin.name !== "@tailwindcss/vite:generate:serve"
    ) {
      return plugin;
    }
    return {
      ...plugin,
      transform: {
        filter: tailwindFilter,
        handler: plugin.transform,
      },
    };
  });
}

export default defineConfig({
  plugins: [
    scopedStylexPlugin(),
    fixStylexWindowsPaths(),
    react(),
    scopedTailwindPlugin(),
    sandboxWorkerCsp(),
  ],
  define: {
    __VUE_OPTIONS_API__: "true",
    __VUE_PROD_DEVTOOLS__: "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "monaco-editor/esm": fileURLToPath(
        new URL("../../node_modules/monaco-editor/esm", import.meta.url),
      ),
    },
    dedupe: ["react", "react-dom", "react-aria-components"],
  },
  server: {
    host: process.env.HARSHA_WEB_HOST || process.env.TESTER_WEB_HOST || "127.0.0.1",
    port: Number(process.env.HARSHA_WEB_PORT || process.env.TESTER_WEB_PORT || "5173"),
    strictPort: false,
    // Pre-transform the app shell so React dep URLs are ready before the browser requests them.
    warmup: {
      clientFiles: [
        "./index.html",
        "./src/main.tsx",
        "./src/features/email-builder/email-builder-screen.tsx",
      ],
    },
    proxy: {
      "/api": {
        target: `http://${process.env.HARSHA_API_HOST || process.env.TESTER_API_HOST || "127.0.0.1"}:${process.env.HARSHA_API_PORT || process.env.TESTER_API_PORT || "8787"}`,
        ws: true,
      },
      "/mcp": `http://${process.env.HARSHA_API_HOST || process.env.TESTER_API_HOST || "127.0.0.1"}:${process.env.HARSHA_API_PORT || process.env.TESTER_API_PORT || "8787"}`,
    },
  },
  // ── Self-hosted WASM asset handling ──
  // Ensure DuckDB .wasm binaries and .worker.js files are treated as static
  // assets by Vite rather than being bundled/inlined. The `?url` import suffix
  // in engine-duckdb.ts triggers Vite's asset pipeline to emit these files.
  assetsInclude: ["**/*.wasm"],
  worker: {
    format: "es",
  },
  optimizeDeps: {
    // Fewer surprise re-bundles → fewer "504 Outdated Optimize Dep" errors after restarts.
    holdUntilCrawlEnd: true,
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-dev-runtime",
      "react-aria-components",
      "@puckeditor/core",
    ],
    // Exclude DuckDB-WASM and SQLite-WASM from dependency pre-bundling since they contain
    // WASM binaries and Web Worker scripts that must be loaded separately.
    exclude: ["@duckdb/duckdb-wasm", "@sqlite.org/sqlite-wasm"],
  },
});
