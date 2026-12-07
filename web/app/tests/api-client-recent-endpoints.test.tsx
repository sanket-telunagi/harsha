import { describe, expect, it } from "bun:test";
import type { CollectionDetail, HistoryEntry } from "../src/features/api-client/api";
import {
  buildEndpointSuggestions,
  clearLegacyRecentUrlsCache,
} from "../src/features/api-client/model";

function makeHistory(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: "h1",
    method: "GET",
    url: "https://api.example.com/v1/users",
    status: 200,
    duration_ms: 42,
    size_bytes: 512,
    error_code: null,
    created_at: Date.now() - 30_000,
    ...overrides,
  };
}

function makeCollection(url: string, name = "Get Users", id = "req-1"): CollectionDetail {
  return {
    summary: {
      id: "col-1",
      name: "Core API",
      description: null,
      owner: { id: "user-1", full_name: "Tester" },
      team_id: null,
      team_access: "none",
      access: "owner",
      can_manage: true,
      revision: 1,
      request_count: 1,
      created_at: 1,
      updated_at: 1,
      updated_by_name: null,
    },
    content: {
      folders: [],
      auth: { type: "none" },
      headers: [],
      variables: [],
    },
    requests: [
      {
        id,
        collection_id: "col-1",
        owner_user_id: "user-1",
        folder: null,
        name,
        method: "POST",
        url,
        sort_order: 0,
        created_at: 1,
        updated_at: 1,
      },
    ],
  };
}

describe("API Client recent endpoints suggestions", () => {
  it("returns no recent or fallback endpoints when history is deleted/empty", () => {
    const suggestions = buildEndpointSuggestions([], {});
    expect(suggestions.recent).toEqual([]);
    expect(suggestions.saved).toEqual([]);

    const fromNull = buildEndpointSuggestions(null, {});
    expect(fromNull.recent).toEqual([]);
    expect(fromNull.saved).toEqual([]);
  });

  it("removes deleted calls immediately and deduplicates newest-first", () => {
    const older = makeHistory({
      id: "h-old",
      method: "GET",
      url: "https://api.example.com/orders",
      status: 500,
    });
    const newest = makeHistory({
      id: "h-new",
      method: "POST",
      url: "https://api.example.com/orders",
      status: 201,
    });
    const second = makeHistory({
      id: "h-2",
      method: "DELETE",
      url: "https://api.example.com/orders/99",
      status: 204,
    });

    const initial = buildEndpointSuggestions([newest, second, older], {});
    expect(initial.recent.map((r) => ({ id: r.id, url: r.url, method: r.method }))).toEqual([
      { id: "history:h-new", url: "https://api.example.com/orders", method: "POST" },
      { id: "history:h-2", url: "https://api.example.com/orders/99", method: "DELETE" },
    ]);

    const afterSingleDelete = buildEndpointSuggestions([second, older], {});
    expect(afterSingleDelete.recent.map((r) => r.id)).toEqual(["history:h-2", "history:h-old"]);

    const afterDeleteAll = buildEndpointSuggestions([], {});
    expect(afterDeleteAll.recent).toEqual([]);
  });

  it("ignores blank URLs in history and collections", () => {
    const blank = makeHistory({ id: "h-blank", url: "   " });
    const valid = makeHistory({ id: "h-valid", url: "https://api.example.com/ok" });
    const result = buildEndpointSuggestions([blank, valid], {
      "col-1": makeCollection("  ", "Blank", "r-blank"),
    });
    expect(result.recent.map((r) => r.url)).toEqual(["https://api.example.com/ok"]);
    expect(result.saved).toEqual([]);
  });

  it("keeps saved collection endpoints separate and excludes URLs already in recent", () => {
    const recent = makeHistory({
      id: "h-1",
      url: "https://api.example.com/shared",
    });
    const details: Record<string, CollectionDetail> = {
      "col-1": makeCollection("https://api.example.com/shared", "Shared", "r-1"),
      "col-2": makeCollection("https://api.example.com/saved-only", "Create Item", "r-2"),
    };

    const result = buildEndpointSuggestions([recent], details);
    expect(result.recent).toHaveLength(1);
    expect(result.saved).toHaveLength(1);
    expect(result.saved[0]).toMatchObject({
      id: "collection:r-2",
      url: "https://api.example.com/saved-only",
      method: "POST",
      source: "collection",
      requestName: "Create Item",
      collectionName: "Core API",
    });

    const afterClearingHistory = buildEndpointSuggestions([], details);
    expect(afterClearingHistory.recent).toEqual([]);
    expect(afterClearingHistory.saved).toHaveLength(2);
  });

  it("purges legacy localStorage recent-URL keys cleanly", () => {
    const store = new Map<string, string>([
      ["tester_api_client_recent_urls_user-1", '["https://stale.example.com"]'],
      ["tester_api_client_recent_urls_default_user", '["https://stale2.example.com"]'],
      ["unrelated_key", "keep"],
    ]);

    const originalStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        get length() {
          return store.size;
        },
        key(index: number) {
          return Array.from(store.keys())[index] ?? null;
        },
        removeItem(key: string) {
          store.delete(key);
        },
      },
    });

    try {
      clearLegacyRecentUrlsCache();
      expect(store.has("tester_api_client_recent_urls_user-1")).toBe(false);
      expect(store.has("tester_api_client_recent_urls_default_user")).toBe(false);
      expect(store.get("unrelated_key")).toBe("keep");
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: originalStorage,
      });
    }
  });
});
