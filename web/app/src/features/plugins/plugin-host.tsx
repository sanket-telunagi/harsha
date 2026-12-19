import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { WidgetErrorBoundary } from "@/features/tools/engine/widget-error-fallback";
import type { ExternalPluginDetail } from "./api";
import {
  createPluginApi,
  ensurePluginExternals,
  HarshaPluginContext,
  type HarshaPluginContextValue,
  type PluginApiEvent,
} from "./sdk-bridge";

type LoadedComponent = React.ComponentType<Record<string, unknown>>;

export interface PluginHostProps {
  plugin: ExternalPluginDetail;
  apiBaseUrlOverride?: string;
  iframeSrcOverride?: string;
  onApiEvent?: (evt: PluginApiEvent) => void;
  onConsoleEvent?: (level: string, message: string) => void;
}

export function PluginHost({
  plugin,
  apiBaseUrlOverride,
  iframeSrcOverride,
  onApiEvent,
  onConsoleEvent,
}: PluginHostProps) {
  if (plugin.ui.mode === "none") {
    return (
      <div
        data-testid="plugin-backend-only"
        className="rounded-xl border border-border bg-card p-24 text-xs text-muted-foreground"
      >
        <p className="font-semibold text-foreground mb-4">{plugin.name} is a backend-only plugin</p>
        <p>
          Proxied API base:{" "}
          <code className="font-mono text-foreground">
            {apiBaseUrlOverride ?? `/api/plugins/${plugin.id}/api/`}
          </code>
        </p>
      </div>
    );
  }

  if (plugin.ui.mode === "iframe") {
    return (
      <IframePluginHost
        plugin={plugin}
        apiBaseUrlOverride={apiBaseUrlOverride}
        iframeSrcOverride={iframeSrcOverride}
        onApiEvent={onApiEvent}
        onConsoleEvent={onConsoleEvent}
      />
    );
  }

  if (plugin.ui.mode === "marimo") {
    return <MarimoPluginHost plugin={plugin} />;
  }

  return (
    <EsmPluginHost
      plugin={plugin}
      apiBaseUrlOverride={apiBaseUrlOverride}
      onApiEvent={onApiEvent}
    />
  );
}

function MarimoPluginHost({ plugin }: { plugin: ExternalPluginDetail }) {
  const src = plugin.effectiveUiEntryUrl || `/api/plugins/${encodeURIComponent(plugin.id)}/marimo/`;
  return (
    <iframe
      title={`${plugin.name} (Marimo)`}
      src={src}
      sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups"
      referrerPolicy="same-origin"
      data-testid={`plugin-marimo-${plugin.id}`}
      className="w-full h-[calc(100vh-140px)] min-h-[640px] rounded-xl border border-border bg-card"
    />
  );
}

function EsmPluginHost({
  plugin,
  apiBaseUrlOverride,
  onApiEvent,
}: {
  plugin: ExternalPluginDetail;
  apiBaseUrlOverride?: string;
  onApiEvent?: (evt: PluginApiEvent) => void;
}) {
  const [Component, setComponent] = useState<LoadedComponent | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const api = useMemo(
    () => createPluginApi(plugin.id, { baseUrlOverride: apiBaseUrlOverride, onEvent: onApiEvent }),
    [plugin.id, apiBaseUrlOverride, onApiEvent],
  );

  const contextValue = useMemo<HarshaPluginContextValue>(
    () => ({
      plugin,
      api,
      toast: {
        success: (msg) => toast.success(msg),
        error: (msg) => toast.error(msg),
        info: (msg) => toast.info(msg),
      },
    }),
    [plugin, api],
  );

  useEffect(() => {
    let cancelled = false;
    const cssHref = plugin.effectiveUiCssUrl;
    let linkEl: HTMLLinkElement | null = null;

    if (
      cssHref &&
      (cssHref.startsWith("/api/plugins/") || cssHref.startsWith("/api/ide/")) &&
      !cssHref.includes("..")
    ) {
      linkEl = document.createElement("link");
      linkEl.rel = "stylesheet";
      linkEl.href = cssHref;
      linkEl.dataset.harshaPluginCss = plugin.id;
      document.head.appendChild(linkEl);
    }

    const entryUrl = plugin.effectiveUiEntryUrl;
    if (!entryUrl) {
      setLoadError("Plugin does not define a UI entry module.");
      setLoading(false);
      return () => {
        linkEl?.remove();
      };
    }

    const isSameOriginPluginPath =
      (entryUrl.startsWith("/api/plugins/") || entryUrl.startsWith("/api/ide/")) &&
      !entryUrl.includes("..") &&
      !entryUrl.startsWith("//");
    const isUntrustedUserPlugin = plugin.scope === "user" && plugin.source !== "ide-preview";

    if (isUntrustedUserPlugin || !isSameOriginPluginPath) {
      setLoadError(
        "ESM plugins running in the host origin are restricted to trusted global plugins or your active IDE preview.",
      );
      setLoading(false);
      return () => {
        linkEl?.remove();
      };
    }

    setLoading(true);
    setLoadError(null);
    setComponent(null);

    ensurePluginExternals();

    void (async () => {
      try {
        const mod = (await import(/* @vite-ignore */ entryUrl)) as Record<string, unknown>;
        const resolved = (mod.default ?? mod.PluginApp ?? mod.App) as LoadedComponent | undefined;
        if (typeof resolved !== "function") {
          throw new Error(`Plugin entry "${entryUrl}" must export a React component as default.`);
        }
        if (!cancelled) {
          setComponent(() => resolved);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Failed to load plugin UI module.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      linkEl?.remove();
    };
  }, [plugin.id, plugin.effectiveUiEntryUrl, plugin.effectiveUiCssUrl]);

  if (loading) {
    return (
      <div
        data-testid="plugin-esm-loading"
        className="rounded-xl border border-border bg-card p-32 text-xs text-muted-foreground animate-pulse"
      >
        Loading {plugin.name} UI bundle...
      </div>
    );
  }

  if (loadError || !Component) {
    return (
      <div
        data-testid="plugin-esm-error"
        className="rounded-xl border border-destructive/40 bg-destructive/5 p-20 text-xs text-destructive"
      >
        <p className="font-semibold">Failed to load plugin UI ({plugin.id})</p>
        <p className="mt-4 font-mono">{loadError || "Missing component export"}</p>
      </div>
    );
  }

  return (
    <HarshaPluginContext.Provider value={contextValue}>
      <WidgetErrorBoundary widgetId={`plugin:${plugin.id}`}>
        <div data-testid={`plugin-esm-root-${plugin.id}`}>
          <Component />
        </div>
      </WidgetErrorBoundary>
    </HarshaPluginContext.Provider>
  );
}

function IframePluginHost({
  plugin,
  apiBaseUrlOverride,
  iframeSrcOverride,
  onApiEvent,
  onConsoleEvent,
}: {
  plugin: ExternalPluginDetail;
  apiBaseUrlOverride?: string;
  iframeSrcOverride?: string;
  onApiEvent?: (evt: PluginApiEvent) => void;
  onConsoleEvent?: (level: string, message: string) => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const api = useMemo(
    () => createPluginApi(plugin.id, { baseUrlOverride: apiBaseUrlOverride, onEvent: onApiEvent }),
    [plugin.id, apiBaseUrlOverride, onApiEvent],
  );

  const iframeSrc = useMemo(() => {
    if (iframeSrcOverride) {
      return iframeSrcOverride;
    }
    if (plugin.ui.devUrl) {
      return plugin.ui.devUrl;
    }
    if (plugin.uiAssetToken) {
      const cleanHtml = plugin.ui.html.replace(/^\/+/, "");
      return `/api/plugins/${encodeURIComponent(plugin.id)}/ui-t/${encodeURIComponent(plugin.uiAssetToken)}/${cleanHtml}`;
    }
    return plugin.effectiveUiEntryUrl || "";
  }, [plugin, iframeSrcOverride]);

  useEffect(() => {
    const syncTheme = () => {
      const isDark = document.documentElement.classList.contains("dark");
      iframeRef.current?.contentWindow?.postMessage(
        { type: "harsha:theme", theme: isDark ? "dark" : "light" },
        "*",
      );
    };

    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "harsha:console" && onConsoleEvent) {
        onConsoleEvent(
          typeof msg.level === "string" ? msg.level : "log",
          typeof msg.message === "string" ? msg.message : JSON.stringify(msg.message),
        );
        return;
      }

      if (msg.type === "harsha:fetch" && typeof msg.id === "number") {
        const path = typeof msg.path === "string" ? msg.path : "/";
        const method = (typeof msg.method === "string" ? msg.method : "GET").toUpperCase();
        const body = msg.body;
        void (async () => {
          try {
            if (!["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(method)) {
              throw new Error(`Disallowed plugin fetch method: ${method}`);
            }
            const data = await api.request(path, {
              method,
              body:
                body === undefined
                  ? undefined
                  : typeof body === "string"
                    ? body
                    : JSON.stringify(body),
            });
            iframeRef.current?.contentWindow?.postMessage(
              { type: "harsha:fetch:res", id: msg.id, ok: true, data },
              "*",
            );
          } catch (err: unknown) {
            iframeRef.current?.contentWindow?.postMessage(
              {
                type: "harsha:fetch:res",
                id: msg.id,
                ok: false,
                error: err instanceof Error ? err.message : "Request failed",
              },
              "*",
            );
          }
        })();
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      observer.disconnect();
      window.removeEventListener("message", onMessage);
    };
  }, [api, onConsoleEvent]);

  // Never allow allow-same-origin on plugin iframes so untrusted HTML cannot access host cookies/DOM.
  const sandboxAttr = "allow-scripts allow-forms";

  return (
    <iframe
      ref={iframeRef}
      title={plugin.name}
      src={iframeSrc}
      sandbox={sandboxAttr}
      data-testid={`plugin-iframe-${plugin.id}`}
      onLoad={() => {
        const isDark = document.documentElement.classList.contains("dark");
        iframeRef.current?.contentWindow?.postMessage(
          { type: "harsha:theme", theme: isDark ? "dark" : "light" },
          "*",
        );
      }}
      className="w-full min-h-[640px] rounded-xl border border-border bg-card"
    />
  );
}
