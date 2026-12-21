import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  clearSessionClientStorage,
  fetchAuthStatus,
  getSessionResetGeneration,
  invalidateAuthStatus,
  registerSessionResetHandler,
} from "../src/features/auth/status";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe("auth status & reset client storage cleanup", () => {
  const originalLocalStorage = globalThis.localStorage;
  const originalSessionStorage = globalThis.sessionStorage;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    invalidateAuthStatus();
    Object.defineProperty(globalThis, "localStorage", {
      value: createMemoryStorage(),
      configurable: true,
    });
    Object.defineProperty(globalThis, "sessionStorage", {
      value: createMemoryStorage(),
      configurable: true,
    });
  });

  afterEach(() => {
    invalidateAuthStatus();
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, "localStorage", {
      value: originalLocalStorage,
      configurable: true,
    });
    Object.defineProperty(globalThis, "sessionStorage", {
      value: originalSessionStorage,
      configurable: true,
    });
  });

  test("clearSessionClientStorage wipes cached request tabs, loadtest, studio, and harsha keys while keeping theme", () => {
    localStorage.setItem(
      "tester_api_client_tabs_v1",
      JSON.stringify({ tabs: [{ key: "1", name: "Get Secret User" }], activeKey: "1" }),
    );
    localStorage.setItem("tester_api_client_env_v1", "env-123");
    localStorage.setItem("tester.apiStudio.environment.ws1", "env-abc");
    localStorage.setItem("loadtest_last_project", "proj-1");
    localStorage.setItem("harsha_k8s_flag_profiles_v1", "[]");
    localStorage.setItem("harsha_ide_workspace_v1", "[]");
    localStorage.setItem("tester_theme", "dark");
    sessionStorage.setItem("loadtest_draft_name", "Old Draft");

    clearSessionClientStorage();

    expect(localStorage.getItem("tester_api_client_tabs_v1")).toBeNull();
    expect(localStorage.getItem("tester_api_client_env_v1")).toBeNull();
    expect(localStorage.getItem("tester.apiStudio.environment.ws1")).toBeNull();
    expect(localStorage.getItem("loadtest_last_project")).toBeNull();
    expect(localStorage.getItem("harsha_k8s_flag_profiles_v1")).toBeNull();
    expect(localStorage.getItem("harsha_ide_workspace_v1")).toBeNull();
    expect(sessionStorage.getItem("loadtest_draft_name")).toBeNull();
    expect(localStorage.getItem("tester_theme")).toBe("dark");
  });

  test("fetchAuthStatus clears stale client tabs when installationEpoch changes or server resets", async () => {
    localStorage.setItem(
      "tester_api_client_tabs_v1",
      JSON.stringify({ tabs: [{ key: "1", name: "Old Request Name" }], activeKey: "1" }),
    );
    localStorage.setItem("tester_installation_epoch", "1000");

    globalThis.fetch = mock(async () =>
      new Response(
        JSON.stringify({
          initialized: false,
          setupStep: "token",
          stage: null,
          passwordReset: "administrator",
          installationEpoch: "2000",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    await fetchAuthStatus(true);
    expect(localStorage.getItem("tester_api_client_tabs_v1")).toBeNull();

    // Repopulate tabs after setup, then simulate another full backend reset with a new epoch
    localStorage.setItem(
      "tester_api_client_tabs_v1",
      JSON.stringify({ tabs: [{ key: "2", name: "Another Request" }], activeKey: "2" }),
    );
    globalThis.fetch = mock(async () =>
      new Response(
        JSON.stringify({
          initialized: true,
          setupStep: null,
          stage: null,
          passwordReset: "administrator",
          installationEpoch: "3000",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    await fetchAuthStatus(true);
    expect(localStorage.getItem("tester_api_client_tabs_v1")).toBeNull();
    expect(localStorage.getItem("tester_installation_epoch")).toBe("3000");
  });

  test("clearSessionClientStorage invokes module reset handlers and advances generation, and null epoch clears stale storage", async () => {
    let cleared = 0;
    const unregister = registerSessionResetHandler(() => {
      cleared += 1;
    });
    const gen0 = getSessionResetGeneration();

    localStorage.setItem(
      "tester_workbook_tabs_v2",
      JSON.stringify([{ id: "tab-1", title: "Old Query", sql: "SELECT 1" }]),
    );
    // Simulate missing installation epoch (e.g. legacy storage or manual removal) when server is initialized
    globalThis.fetch = mock(async () =>
      new Response(
        JSON.stringify({
          initialized: true,
          setupStep: null,
          stage: "full",
          user: { id: "user-1", email: "a@example.com", fullName: "A", platformRole: "admin" },
          team: { id: "team-1", name: "Team 1", slug: "team-1", role: "owner" },
          passwordReset: "administrator",
          installationEpoch: "4000",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    await fetchAuthStatus(true);
    expect(localStorage.getItem("tester_workbook_tabs_v2")).toBeNull();
    expect(cleared).toBe(1);
    expect(getSessionResetGeneration()).toBeGreaterThan(gen0);

    // Switching team within the same epoch also resets module caches & stale tabs
    localStorage.setItem("loadtest_last_project", "proj-team-1");
    globalThis.fetch = mock(async () =>
      new Response(
        JSON.stringify({
          initialized: true,
          setupStep: null,
          stage: "full",
          user: { id: "user-1", email: "a@example.com", fullName: "A", platformRole: "admin" },
          team: { id: "team-2", name: "Team 2", slug: "team-2", role: "owner" },
          passwordReset: "administrator",
          installationEpoch: "4000",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    await fetchAuthStatus(true);
    expect(localStorage.getItem("loadtest_last_project")).toBeNull();
    expect(cleared).toBe(2);
    unregister();
  });
});
