import { describe, expect, test } from "bun:test";
import { resolveLegacyAdminRedirect } from "./nav";
import { parseAdminSearch } from "./search";

describe("parseAdminSearch", () => {
  test("clamps and drops default values", () => {
    expect(parseAdminSearch({ page: "1", pageSize: "25", q: "  " })).toEqual({});
    expect(parseAdminSearch({ page: "3", pageSize: "50", q: " alice ", status: "active" })).toEqual({
      page: 3,
      pageSize: 50,
      q: "alice",
      status: "active",
    });
    expect(parseAdminSearch({ pageSize: "999" })).toEqual({ pageSize: 200 });
  });

  test("parses boolean and timestamp params", () => {
    expect(parseAdminSearch({ includeInactive: "true", since: "1700000000000" })).toEqual({
      includeInactive: true,
      since: 1700000000000,
    });
  });
});

describe("resolveLegacyAdminRedirect", () => {
  test("maps all legacy ?tab= values to nested routes", () => {
    expect(resolveLegacyAdminRedirect("overview")).toBeNull();
    expect(resolveLegacyAdminRedirect("modules")).toBe("/admin/modules");
    expect(resolveLegacyAdminRedirect("mcp")).toBe("/admin/mcp");
    expect(resolveLegacyAdminRedirect("users")).toBe("/admin/users");
    expect(resolveLegacyAdminRedirect("teams")).toBe("/admin/teams");
    expect(resolveLegacyAdminRedirect("backup")).toBe("/admin/backup");
    expect(resolveLegacyAdminRedirect("policies")).toBe("/admin/policies");
    expect(resolveLegacyAdminRedirect("storage")).toBe("/admin/storage");
    expect(resolveLegacyAdminRedirect("logs")).toBe("/admin/logs");
    expect(resolveLegacyAdminRedirect("scheduler")).toBe("/admin/scheduler");
    expect(resolveLegacyAdminRedirect("mail")).toBe("/admin/mail");
    expect(resolveLegacyAdminRedirect("runtime")).toBe("/admin/runtime");
    expect(resolveLegacyAdminRedirect("updates")).toBe("/admin/updates");
    expect(resolveLegacyAdminRedirect("unknown")).toBeNull();
  });
});
