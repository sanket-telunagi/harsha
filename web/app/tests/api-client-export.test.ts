import { describe, expect, it } from "bun:test";
import type { CollectionDetail, RequestDetail } from "../src/features/api-client/api";
import {
  exportOpenApiCollection,
  exportPostmanCollection,
} from "../src/features/api-client/export-service";
import { parseOpenAPI, parsePostman } from "../src/features/api-client/import-service";

const collection: CollectionDetail = {
  summary: {
    id: "collection-1",
    name: "Accounts",
    description: "Account API",
    owner: { id: "user-1", full_name: "Test User" },
    team_id: null,
    team_access: "none",
    access: "owner",
    can_manage: true,
    revision: 1,
    request_count: 1,
    created_at: 0,
    updated_at: 0,
    updated_by_name: null,
  },
  content: {
    folders: [{ id: "folder-1", name: "Users", parent_id: null }],
    auth: { type: "bearer", token: "{{token}}" },
    headers: [{ name: "X-Workspace", value: "accounts", enabled: true }],
    variables: [{ key: "token", value: "secret", enabled: true }],
  },
  requests: [
    {
      id: "request-1",
      collection_id: "collection-1",
      owner_user_id: "user-1",
      folder: "folder-1",
      name: "Create user",
      method: "POST",
      url: "https://api.example.test/users?active=true",
      sort_order: 0,
      created_at: 0,
      updated_at: 0,
    },
  ],
};

const request: RequestDetail = {
  summary: collection.requests[0]!,
  data: {
    headers: [{ name: "X-Client", value: "web", enabled: true }],
    params: [{ key: "active", value: "true", enabled: true }],
    auth: { type: "inherit" },
    body_type: "json",
    body_content: '{"name":"Ada"}',
    timeout_seconds: 30,
    follow_redirects: true,
    tls_verify: true,
    tunnel_target_id: null,
    tunnel_id: null,
    pre_request_script: null,
    post_request_script: null,
  },
};

describe("API collection export", () => {
  it("exports a Postman v2.1 collection with nested folders, variables, auth, and request data", () => {
    const exported = exportPostmanCollection(collection, [request]);
    const imported = parsePostman(JSON.stringify(exported)).collections[0]!;

    expect(exported.info.schema).toContain("v2.1.0");
    expect(imported.name).toBe("Accounts");
    expect(imported.content.variables[0]?.key).toBe("token");
    expect(imported.content.auth).toMatchObject({ type: "bearer", token: "{{token}}" });
    expect(imported.requests[0]).toMatchObject({
      name: "Create user",
      method: "POST",
      folder: imported.content.folders[0]?.id,
    });
    expect(imported.requests[0]?.data).toMatchObject({
      body_type: "json",
      body_content: '{"name":"Ada"}',
    });
    expect(imported.requests[0]?.data.headers).toContainEqual(
      expect.objectContaining({ name: "X-Client", value: "web", enabled: true }),
    );
    expect(imported.requests[0]?.url).toBe("https://api.example.test/users?active=true");
    expect(imported.requests[0]?.data.params).toContainEqual(
      expect.objectContaining({ key: "active", value: "true", enabled: true }),
    );
    expect(imported.requests[0]?.data.headers).toContainEqual(
      expect.objectContaining({ name: "X-Workspace", value: "accounts" }),
    );
  });

  it("exports a valid OpenAPI document for import with server, path, operation, and parameters", () => {
    const exported = exportOpenApiCollection(collection, [request]);
    const imported = parseOpenAPI(JSON.stringify(exported)).collections[0]!;

    expect(exported.openapi).toBe("3.0.3");
    expect(exported.servers).toEqual([{ url: "https://api.example.test" }]);
    expect(imported.name).toBe("Accounts");
    expect(imported.requests[0]).toMatchObject({
      name: "Create user",
      method: "POST",
      url: "https://api.example.test/users",
      folder: imported.content.folders[0]?.id,
    });
    expect(imported.requests[0]?.data.params).toContainEqual(
      expect.objectContaining({ key: "active", value: "true" }),
    );
    expect(imported.requests[0]?.data.body_type).toBe("json");
  });
});
