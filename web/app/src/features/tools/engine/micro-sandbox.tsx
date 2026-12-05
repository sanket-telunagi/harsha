/**
 * Custom HTML/JS UI for a tool, isolated in a sandboxed iframe.
 *
 * The frame has an opaque origin (`sandbox="allow-scripts"` without
 * `allow-same-origin`) and a CSP that blocks network access, so it cannot read
 * Tester's cookies, DOM, or storage, or send data anywhere. It talks to the
 * host only through `postMessage`:
 *
 *   frame -> host  {type: "tester:execute", id, action, params}
 *   host  -> frame {type: "tester:result", id, ok, result, error, logs}
 *   host  -> frame {type: "tester:data", data}      (bound `data` input)
 *   frame -> host  {type: "tester:emit", payload}   (the `onMessage` output)
 *
 * The host only runs actions of the tool that owns the widget.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { executeCustomTool } from "../api";

const FRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:";

const SANDBOX_THEME_CSS = `<style>
:root {
  color-scheme: light;
  --bg: #ffffff;
  --card: #f8fafc;
  --subtle: #f1f5f9;
  --border: #e2e8f0;
  --text: #0f172a;
  --muted: #64748b;
  --primary: #2563eb;
  --primary-fg: #ffffff;
  --success: #059669;
  --warn: #d97706;
  --danger: #dc2626;
  --radius: 8px;
  --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: ui-monospace, "JetBrains Mono", "Fira Code", monospace;
}
html.dark {
  color-scheme: dark;
  --bg: #09090b;
  --card: #18181b;
  --subtle: #27272a;
  --border: #27272a;
  --text: #f4f4f5;
  --muted: #a1a1aa;
  --primary: #3b82f6;
  --primary-fg: #ffffff;
  --success: #10b981;
  --warn: #f59e0b;
  --danger: #ef4444;
}
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0;
  padding: 14px;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-sans);
  font-size: 13px;
  line-height: 1.5;
}
.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 14px;
}
.stack { display: flex; flex-direction: column; gap: 10px; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 32px; padding: 0 12px; border-radius: 6px; border: 1px solid var(--border);
  background: var(--card); color: var(--text); font-size: 12px; font-weight: 600;
  cursor: pointer; transition: opacity 0.15s ease, background 0.15s ease;
}
.btn:hover { background: var(--subtle); }
.btn-primary {
  background: var(--primary); color: var(--primary-fg); border-color: transparent;
}
.btn-primary:hover { opacity: 0.92; background: var(--primary); }
.input, select, textarea {
  width: 100%; min-height: 32px; padding: 6px 10px; border-radius: 6px;
  border: 1px solid var(--border); background: var(--bg); color: var(--text);
  font-family: inherit; font-size: 12px; outline: none;
}
.input:focus, select:focus, textarea:focus { border-color: var(--primary); }
.badge {
  display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
  font-size: 11px; font-weight: 600; border: 1px solid var(--border);
  background: var(--subtle); color: var(--muted);
}
.badge-ok { color: var(--success); border-color: color-mix(in srgb, var(--success) 35%, transparent); }
.badge-warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 35%, transparent); }
.badge-err { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 35%, transparent); }
.kpi-value { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
.kpi-label { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
table { width: 100%; border-collapse: collapse; font-size: 12px; font-family: var(--font-mono); }
th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid var(--border); }
th { font-family: var(--font-sans); font-size: 11px; color: var(--muted); font-weight: 600; background: var(--subtle); }
pre {
  margin: 0; padding: 10px; border-radius: 6px; background: var(--subtle);
  border: 1px solid var(--border); font-family: var(--font-mono); font-size: 11px; overflow: auto;
}
</style>`;

/** Injected before the author's HTML: a `tester` helper wrapping the message protocol. */
const BRIDGE = `<script>
(() => {
  let seq = 0;
  const pending = new Map();
  const listeners = [];
  window.addEventListener("message", (event) => {
    const msg = event.data || {};
    if (msg.type === "tester:result" && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.ok ? resolve(msg) : reject(Object.assign(new Error(msg.error || "Action failed"), msg));
    } else if (msg.type === "tester:data") {
      window.tester.data = msg.data;
      listeners.forEach((fn) => fn(msg.data));
    } else if (msg.type === "tester:theme") {
      document.documentElement.classList.toggle("dark", msg.theme === "dark");
    }
  });
  window.tester = {
    data: undefined,
    run(action, params) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        parent.postMessage({ type: "tester:execute", id, action, params: params || {} }, "*");
      });
    },
    onData(fn) { listeners.push(fn); if (window.tester.data !== undefined) fn(window.tester.data); },
    emit(payload) { parent.postMessage({ type: "tester:emit", payload }, "*"); },
  };
})();
</script>`;

export function buildSandboxDocument(html: string, options?: { theme?: "dark" | "light" }): string {
  const themeClass = options?.theme === "dark" ? ' class="dark"' : "";
  return `<!doctype html><html${themeClass}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">${SANDBOX_THEME_CSS}${BRIDGE}</head><body>${html}</body></html>`;
}

export interface MicroSandboxProps {
  html: string;
  toolId: string | null;
  allowedActions: string[];
  data?: unknown;
  height?: number;
  onMessage?: (payload: unknown) => void;
  testId?: string;
}

export function MicroSandbox({
  html,
  toolId,
  allowedActions,
  data,
  height = 320,
  onMessage,
  testId,
}: MicroSandboxProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("dark")
      ? "dark"
      : "light",
  );
  const srcDoc = useMemo(() => buildSandboxDocument(html, { theme }), [html, theme]);
  const allowed = useMemo(() => new Set(["run", ...allowedActions]), [allowedActions]);

  const post = useCallback((message: unknown) => {
    frameRef.current?.contentWindow?.postMessage(message, "*");
  }, []);

  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const obs = new MutationObserver(() => {
      const next = document.documentElement.classList.contains("dark") ? "dark" : "light";
      setTheme(next);
      post({ type: "tester:theme", theme: next });
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, [post]);

  useEffect(() => {
    const onWindowMessage = async (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const msg = (event.data ?? {}) as Record<string, any>;
      if (msg.type === "tester:emit") {
        onMessage?.(msg.payload);
        return;
      }
      if (msg.type !== "tester:execute") return;
      const reply = (body: Record<string, unknown>) =>
        post({ type: "tester:result", id: msg.id, ...body });
      const action = String(msg.action ?? "");
      if (!toolId) {
        reply({ ok: false, error: "Save the tool to run its actions." });
        return;
      }
      if (!allowed.has(action)) {
        reply({ ok: false, error: `This tool has no action named "${action}".` });
        return;
      }
      const params = msg.params && typeof msg.params === "object" ? msg.params : {};
      try {
        const res = await executeCustomTool(toolId, action, params);
        reply({ ok: res.success, result: res.result, error: res.error, logs: res.logs ?? [] });
      } catch (err: any) {
        reply({ ok: false, error: err?.message ?? "The action could not be started." });
      }
    };
    window.addEventListener("message", onWindowMessage);
    return () => window.removeEventListener("message", onWindowMessage);
  }, [toolId, allowed, onMessage, post]);

  useEffect(() => {
    if (data !== undefined) post({ type: "tester:data", data });
  }, [data, post]);

  return (
    <iframe
      ref={frameRef}
      title="Custom tool UI"
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      onLoad={() => data !== undefined && post({ type: "tester:data", data })}
      data-testid={testId}
      style={{ height }}
      className="w-full rounded border border-border bg-background"
    />
  );
}
