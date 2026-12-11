import { describe, expect, test } from "bun:test";
import { createPluginApi, ensurePluginExternals, sdkExports } from "./sdk-bridge";

describe("harsha plugin frontend SDK bridge", () => {
  test("registers React 19 and @harsha/plugin-sdk externals on globalThis", () => {
    ensurePluginExternals();
    const externals = globalThis.__HARSHA_PLUGIN_EXTERNALS__;
    expect(externals).toBeDefined();
    expect(externals?.react).toBeDefined();
    expect(externals?.["react-dom"]).toBeDefined();
    expect(externals?.["react/jsx-runtime"]).toBeDefined();
    expect(externals?.["react/jsx-dev-runtime"]).toBeDefined();
    expect(externals?.["@harsha/plugin-sdk"]).toBe(sdkExports);
  });

  test("createPluginApi constructs per-plugin proxy URLs", () => {
    const api = createPluginApi("acme-ops");
    expect(api.baseUrl).toBe("/api/plugins/acme-ops/api");
  });
});
