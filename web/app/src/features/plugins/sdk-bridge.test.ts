import { describe, expect, test } from "bun:test";
import {
  createPluginApi,
  ensurePluginExternals,
  type PluginApiEvent,
  sdkExports,
} from "./sdk-bridge";

describe("harsha plugin frontend SDK bridge", () => {
  test("registers React 19 and @harsha/plugin-sdk externals on globalThis", () => {
    ensurePluginExternals();
    const externals = globalThis.__HARSHA_PLUGIN_EXTERNALS__;
    expect(externals).toBeDefined();
    expect(externals?.react).toBeDefined();
    expect(externals?.["react-dom"]).toBeDefined();
    expect(externals?.["react/jsx-runtime"]).toBeDefined();
    expect(externals?.["react/jsx-dev-runtime"]).toBeDefined();
    const devRuntime = externals?.["react/jsx-dev-runtime"] as { jsxDEV?: unknown } | undefined;
    expect(typeof devRuntime?.jsxDEV).toBe("function");
    expect(externals?.["@harsha/plugin-sdk"]).toBe(sdkExports);
  });

  test("createPluginApi constructs per-plugin proxy URLs and honors baseUrlOverride", () => {
    const api = createPluginApi("acme-ops");
    expect(api.baseUrl).toBe("/api/plugins/acme-ops/api");

    const previewApi = createPluginApi("acme-ops", {
      baseUrlOverride: "/api/ide/projects/p1/preview/api/",
    });
    expect(previewApi.baseUrl).toBe("/api/ide/projects/p1/preview/api");
  });

  test("createPluginApi emits network events when onEvent is provided", async () => {
    const events: PluginApiEvent[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

    try {
      const api = createPluginApi("acme-ops", {
        baseUrlOverride: "/api/ide/projects/p1/preview/api",
        onEvent: (event) => {
          events.push(event);
        },
      });
      const res = await api.get<{ ok: boolean }>("/echo");
      expect(res.ok).toBe(true);
      expect(events).toHaveLength(1);
      expect(events[0]?.method).toBe("GET");
      expect(events[0]?.path).toBe("/echo");
      expect(events[0]?.status).toBe(200);
      expect(events[0]?.ok).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
