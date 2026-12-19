import * as React from "react";
import * as ReactJsxDevRuntime from "react/jsx-dev-runtime";
import * as ReactJsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import { toast } from "@/components/ui/sonner";
import type { ExternalPluginDetail } from "./api";

export interface PluginApiEvent {
  id: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  ok: boolean;
  error?: string;
  timestamp: string;
}

export interface PluginApiClient {
  baseUrl: string;
  request<T = unknown>(path: string, init?: RequestInit): Promise<T>;
  get<T = unknown>(path: string): Promise<T>;
  post<T = unknown>(path: string, body?: unknown): Promise<T>;
  put<T = unknown>(path: string, body?: unknown): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown): Promise<T>;
  del<T = unknown>(path: string): Promise<T>;
}

export interface HarshaPluginContextValue {
  plugin: ExternalPluginDetail;
  api: PluginApiClient;
  toast: {
    success: (msg: string) => void;
    error: (msg: string) => void;
    info: (msg: string) => void;
  };
}

export const HarshaPluginContext = React.createContext<HarshaPluginContextValue | null>(null);

export function useHarshaPlugin(): HarshaPluginContextValue {
  const ctx = React.useContext(HarshaPluginContext);
  if (!ctx) {
    throw new Error("useHarshaPlugin() must be used inside a Harsha plugin host.");
  }
  return ctx;
}

export function createPluginApi(
  pluginId: string,
  options?: {
    baseUrlOverride?: string;
    onEvent?: (evt: PluginApiEvent) => void;
  },
): PluginApiClient {
  const baseUrl = (
    options?.baseUrlOverride ?? `/api/plugins/${encodeURIComponent(pluginId)}/api`
  ).replace(/\/+$/, "");

  const safeOrigin = typeof window !== "undefined" ? window.location.origin : "http://localhost";
  const expectedPrefix = `${new URL(baseUrl, safeOrigin).pathname.replace(/\/+$/, "")}/`;

  async function request<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
    if (
      typeof path !== "string" ||
      path.includes("\\") ||
      path.includes("\0") ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path) ||
      path.startsWith("//")
    ) {
      throw new Error("Invalid plugin API path.");
    }
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    if (normalizedPath.split("/").some((seg) => seg === ".." || seg === ".")) {
      throw new Error("Path traversal is not permitted in plugin API requests.");
    }
    const resolved = new URL(`${baseUrl}${normalizedPath}`, safeOrigin);
    if (resolved.origin !== safeOrigin || !resolved.pathname.startsWith(expectedPrefix)) {
      throw new Error("Plugin API path escaped plugin namespace.");
    }
    const url = `${resolved.pathname}${resolved.search}`;
    const method = (init.method || "GET").toUpperCase();
    if (!["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(method)) {
      throw new Error(`Unsupported HTTP method: ${method}`);
    }
    const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
    const headers: Record<string, string> = {
      "x-tester-client": "web",
      ...(!isFormData && init.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(init.headers as Record<string, string> | undefined),
    };

    const t0 = performance.now();
    const res = await fetch(url, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      headers,
    });
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    const durationMs = Math.round(performance.now() - t0);
    if (!res.ok) {
      const errObj =
        parsed && typeof parsed === "object" && "error" in parsed
          ? (parsed as { error?: { message?: string } }).error
          : undefined;
      const errMsg = errObj?.message || `Plugin API failed (${res.status})`;
      options?.onEvent?.({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        method,
        path: normalizedPath,
        status: res.status,
        durationMs,
        ok: false,
        error: errMsg,
        timestamp: new Date().toLocaleTimeString(),
      });
      throw new Error(errMsg);
    }
    options?.onEvent?.({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      method,
      path: normalizedPath,
      status: res.status,
      durationMs,
      ok: true,
      timestamp: new Date().toLocaleTimeString(),
    });
    return parsed as T;
  }

  return {
    baseUrl,
    request,
    get: <T = unknown>(path: string) => request<T>(path, { method: "GET" }),
    post: <T = unknown>(path: string, body?: unknown) =>
      request<T>(path, {
        method: "POST",
        body:
          body === undefined
            ? undefined
            : typeof body === "string" || body instanceof FormData
              ? body
              : JSON.stringify(body),
      }),
    put: <T = unknown>(path: string, body?: unknown) =>
      request<T>(path, {
        method: "PUT",
        body:
          body === undefined
            ? undefined
            : typeof body === "string" || body instanceof FormData
              ? body
              : JSON.stringify(body),
      }),
    patch: <T = unknown>(path: string, body?: unknown) =>
      request<T>(path, {
        method: "PATCH",
        body:
          body === undefined
            ? undefined
            : typeof body === "string" || body instanceof FormData
              ? body
              : JSON.stringify(body),
      }),
    del: <T = unknown>(path: string) => request<T>(path, { method: "DELETE" }),
  };
}

export function PluginHeader({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-12 pb-12 border-b border-border">
      <div>
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {subtitle ? <p className="text-xs text-muted-foreground mt-2">{subtitle}</p> : null}
      </div>
      {right ? <div className="flex items-center gap-8">{right}</div> : null}
    </div>
  );
}

export function PluginCard({
  title,
  children,
  className = "",
}: {
  title?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-border bg-card p-16 ${className}`.trim()}>
      {title ? <h3 className="text-xs font-semibold text-foreground mb-12">{title}</h3> : null}
      {children}
    </section>
  );
}

export function PluginButton({
  children,
  variant = "primary",
  className = "",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary";
}) {
  const tone =
    variant === "primary"
      ? "bg-primary text-primary-foreground hover:opacity-90"
      : "border border-border bg-background text-foreground hover:bg-muted";
  return (
    <button
      {...rest}
      className={`inline-flex items-center justify-center gap-6 h-32 px-14 rounded-md text-xs font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${tone} ${className}`.trim()}
    >
      {children}
    </button>
  );
}

export function PluginBadge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center px-8 py-2 rounded-md border border-line bg-subtle text-[11px] font-mono text-muted-foreground">
      {children}
    </span>
  );
}

export const sdkExports = {
  HarshaPluginContext,
  useHarshaPlugin,
  createPluginApi,
  PluginCard,
  PluginHeader,
  PluginButton,
  PluginBadge,
  toast,
};

declare global {
  var __HARSHA_PLUGIN_EXTERNALS__: Record<string, unknown> | undefined;
}

export function ensurePluginExternals(): void {
  const jsxDevRuntimeFallback = {
    ...ReactJsxDevRuntime,
    Fragment: ReactJsxDevRuntime.Fragment ?? ReactJsxRuntime.Fragment,
    jsxDEV: ReactJsxDevRuntime.jsxDEV ?? ReactJsxRuntime.jsx,
  };
  globalThis.__HARSHA_PLUGIN_EXTERNALS__ = {
    react: React,
    "react-dom": ReactDOM,
    "react/jsx-runtime": ReactJsxRuntime,
    "react/jsx-dev-runtime": jsxDevRuntimeFallback,
    "@harsha/plugin-sdk": sdkExports,
  };
}

ensurePluginExternals();
