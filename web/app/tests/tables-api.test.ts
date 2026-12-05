import { describe, expect, it } from "bun:test";
import {
  fromServerTable,
  tablesApi,
  toServerTablePayload,
} from "../src/features/tables/tables-api";

describe("tables API", () => {
  it("preserves primary-key and schema settings when saving a server table", () => {
    const table = fromServerTable({
      id: "tbl_1",
      owner_user_id: "user_1",
      name: "Orders",
      description: "",
      primary_key_column: "order_id",
      schema_mode: "strict",
      columns: [],
      rows: [],
      views: [],
      active_view_id: "view_default",
      metadata: {},
      created_at: 1,
      updated_at: 2,
    });

    const payload = toServerTablePayload(table);

    expect(payload.primary_key_column).toBe("order_id");
    expect(payload.schema_mode).toBe("strict");
  });

  it("notifies the current client after a table capture succeeds", async () => {
    const eventTarget = new EventTarget();
    const events: string[][] = [];
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const originalFetch = globalThis.fetch;
    Object.defineProperty(globalThis, "window", { value: eventTarget, configurable: true });
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          table_id: "tbl_1",
          table_name: "Orders",
          inserted: 1,
          updated: 0,
          total_rows: 1,
          added_columns: ["order_id"],
          row_ids: ["row_1"],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    eventTarget.addEventListener("tester:server-change", (event) => {
      events.push((event as CustomEvent<{ resources: string[] }>).detail.resources);
    });

    try {
      const result = await tablesApi.capture({
        table: "Orders",
        records: [{ order_id: 7 }],
      });

      expect(result.total_rows).toBe(1);
      expect(events).toEqual([["tables"]]);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
      else Reflect.deleteProperty(globalThis, "window");
    }
  });
});
