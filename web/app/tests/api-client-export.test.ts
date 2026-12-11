import { describe, expect, it } from "bun:test";
import type { CollectionDetail, RequestDetail } from "../src/features/api-client/api";
import { parseEnvironmentFile } from "../src/features/api-client/environment-import";
import {
  exportDotEnvEnvironment,
  exportOpenApiCollection,
  exportOpenApiYaml,
  exportPostmanCollection,
  exportPostmanEnvironment,
  exportTesterCollection,
  exportTesterEnvironment,
  serializeAllEnvironmentsExport,
  serializeEnvironmentExport,
} from "../src/features/api-client/export-service";
import {
  parseImportPayload,
  parseOpenAPI,
  parsePostman,
} from "../src/features/api-client/import-service";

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

  it("round-trips binary and multipart file bodies in Postman v2.1 export", () => {
    const binaryReq: RequestDetail = {
      ...request,
      summary: { ...request.summary, id: "req-bin", name: "Upload Binary" },
      data: {
        ...request.data,
        body_type: "binary",
        body_content: JSON.stringify({
          filename: "archive.zip",
          mime_type: "application/zip",
          size: 4,
          data_base64: "UEsDBg==",
        }),
      },
    };
    const formReq: RequestDetail = {
      ...request,
      summary: { ...request.summary, id: "req-form", name: "Upload Form" },
      data: {
        ...request.data,
        body_type: "form-data",
        body_content: JSON.stringify([
          { key: "title", value: "doc", enabled: true },
          {
            key: "file",
            value: "doc.pdf",
            enabled: true,
            type: "file",
            src: "doc.pdf",
            content_type: "application/pdf",
          },
        ]),
      },
    };
    const exported = exportPostmanCollection(collection, [binaryReq, formReq]);
    const imported = parsePostman(JSON.stringify(exported)).collections[0]!;
    expect(imported.requests[0]?.data.body_type).toBe("binary");
    expect(imported.requests[1]?.data.body_type).toBe("form-data");
  });
});

describe("API environment export", () => {
  const sampleEnv = {
    id: "env-prod",
    name: "Production",
    variables: [
      { key: "BASE_URL", value: "https://api.example.com", enabled: true, secret: false },
      { key: "API_TOKEN", value: "tok-super-secret", enabled: true, secret: true },
      { key: "LEGACY_FLAG", value: "hello world", enabled: false, secret: false },
    ],
  };

  it("exports Postman v2.1 environment preserving secret and enabled flags and round-trips", () => {
    const exported = exportPostmanEnvironment(sampleEnv);
    expect(exported._postman_variable_scope).toBe("environment");
    expect(exported.values).toEqual([
      { key: "BASE_URL", value: "https://api.example.com", type: "default", enabled: true },
      { key: "API_TOKEN", value: "tok-super-secret", type: "secret", enabled: true },
      { key: "LEGACY_FLAG", value: "hello world", type: "default", enabled: false },
    ]);

    const reparsed = parseEnvironmentFile(JSON.stringify(exported), "Production.postman_environment.json");
    expect(reparsed).toHaveLength(1);
    expect(reparsed[0]).toEqual({
      name: "Production",
      variables: sampleEnv.variables,
    });
  });

  it("exports Tester JSON and DotEnv formats and supports secret redaction", () => {
    const testerJson = exportTesterEnvironment(sampleEnv, { includeSecrets: false });
    expect(testerJson.schema).toBe("tester_rs/environment/v1");
    expect(testerJson.variables[1]).toEqual({
      key: "API_TOKEN",
      value: "",
      enabled: true,
      secret: true,
    });
    const reparsedTester = parseEnvironmentFile(JSON.stringify(testerJson));
    expect(reparsedTester[0]?.name).toBe("Production");
    expect(reparsedTester[0]?.variables[0]?.value).toBe("https://api.example.com");

    const dotenv = exportDotEnvEnvironment(sampleEnv);
    expect(dotenv).toContain("BASE_URL=https://api.example.com");
    expect(dotenv).toContain("API_TOKEN=tok-super-secret");
    expect(dotenv).toContain('# LEGACY_FLAG="hello world"');

    const reparsedEnv = parseEnvironmentFile(dotenv, "Production.env");
    expect(reparsedEnv[0]?.variables).toEqual([
      { key: "BASE_URL", value: "https://api.example.com", enabled: true, secret: false },
      { key: "API_TOKEN", value: "tok-super-secret", enabled: true, secret: true },
    ]);

    const redactedDotenv = serializeEnvironmentExport(sampleEnv, "dotenv", { includeSecrets: false });
    expect(redactedDotenv.filename).toBe("Production.env");
    expect(redactedDotenv.content).toContain("API_TOKEN=\n");
    expect(redactedDotenv.content).not.toContain("tok-super-secret");
  });

  it("exports all environments together and round-trips through parseEnvironmentFile", () => {
    const secondEnv = {
      id: "env-stage",
      name: "Staging",
      variables: [{ key: "BASE_URL", value: "https://staging.example.com", enabled: true, secret: false }],
    };
    const bundle = serializeAllEnvironmentsExport([sampleEnv, secondEnv], "postman", {
      includeSecrets: false,
    });
    expect(bundle.filename).toBe("environments.postman_environment.json");
    const parsed = parseEnvironmentFile(bundle.content, bundle.filename);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.name).toBe("Production");
    expect(parsed[0]?.variables.find((v) => v.key === "API_TOKEN")?.value).toBe("");
    expect(parsed[1]?.name).toBe("Staging");
  });
});

describe("API collection export URL, variables, OpenAPI, and Tester v1 fixes", () => {
  const templatedReq: RequestDetail = {
    summary: {
      id: "req-tpl",
      collection_id: "collection-1",
      owner_user_id: "user-1",
      folder: "folder-1",
      name: "Get Tenant User",
      method: "GET",
      url: "{{base_url}}/v1/users/:userId?active={{is_active}}",
      sort_order: 1,
      created_at: 0,
      updated_at: 0,
    },
    data: {
      headers: [
        { name: "X-Workspace", value: "override-val", enabled: true },
        { name: "X-Tenant", value: "{{tenant_id}}", enabled: true },
      ],
      params: [{ key: "debug", value: "true", enabled: false, description: "Debug mode" }],
      auth: { type: "inherit" },
      body_type: "none",
      body_content: null,
      timeout_seconds: 15,
      follow_redirects: false,
      tls_verify: false,
      tunnel_target_id: null,
      tunnel_id: null,
      pre_request_script: null,
      post_request_script: null,
    },
  };

  const portReq: RequestDetail = {
    ...templatedReq,
    summary: {
      ...templatedReq.summary,
      id: "req-port",
      name: "Port Endpoint",
      url: "https://api.example.com:8443/v2/items/:itemId?env={{$guid}}",
      sort_order: 2,
    },
    data: {
      ...templatedReq.data,
      params: [],
      follow_redirects: true,
      tls_verify: true,
    },
  };

  it("builds complete Postman v2.1 url objects (host, path, port, variable, query) and surfaces referenced variables", () => {
    const exported = exportPostmanCollection(collection, [templatedReq, portReq]) as any;
    const folder = exported.item[0];
    const pmTpl = folder.item[0];
    const pmPort = folder.item[1];

    // Variable host URL: no fake protocol, host=["{{base_url}}"], path segments & :userId variable present
    expect(pmTpl.request.url).toMatchObject({
      raw: "{{base_url}}/v1/users/:userId?active={{is_active}}",
      host: ["{{base_url}}"],
      path: ["v1", "users", ":userId"],
      variable: [{ key: "userId", value: "" }],
    });
    expect(pmTpl.request.url.protocol).toBeUndefined();
    expect(pmTpl.request.url.query).toEqual([
      { key: "active", value: "{{is_active}}", disabled: false },
      { key: "debug", value: "true", disabled: true, description: "Debug mode" },
    ]);
    expect(pmTpl.protocolProfileBehavior).toEqual({ followRedirects: false, strictSSL: false });

    // Standard HTTPS URL with explicit port & path param
    expect(pmPort.request.url).toMatchObject({
      raw: "https://api.example.com:8443/v2/items/:itemId?env={{$guid}}",
      protocol: "https",
      host: ["api", "example", "com"],
      port: "8443",
      path: ["v2", "items", ":itemId"],
      variable: [{ key: "itemId", value: "" }],
    });

    // Referenced variable names surfaced without dynamic $guid
    const varKeys = exported.variable.map((v: any) => v.key);
    expect(varKeys).toEqual(
      expect.arrayContaining(["token", "base_url", "is_active", "tenant_id"]),
    );
    expect(varKeys).not.toContain("$guid");

    // Even if strict importer ignores `raw` and rebuilds URL solely from host/path/port/query:
    const noRaw = structuredClone(exported);
    delete noRaw.item[0].item[1].request.url.raw;
    const rebuilt = parsePostman(JSON.stringify(noRaw)).collections[0]!;
    expect(rebuilt.requests[1]?.url).toBe("https://api.example.com:8443/v2/items/:itemId?env={{$guid}}");
  });

  it("exports valid OpenAPI 3.0 JSON and YAML with templated server variables, leading slash paths, deduped headers, and preserved variables", () => {
    const openapi = exportOpenApiCollection(collection, [templatedReq, request]) as any;
    expect(openapi.openapi).toBe("3.0.3");
    expect(openapi.servers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: "{base_url}",
          variables: { base_url: expect.objectContaining({ default: "https://api.example.com" }) },
        }),
        { url: "https://api.example.test" },
      ]),
    );
    expect(Object.keys(openapi.paths)).toEqual(["/v1/users/{userId}", "/users"]);
    const userOp = openapi.paths["/v1/users/{userId}"].get;
    // Header X-Workspace deduplicated (request value wins over collection default)
    const workspaceHeaders = userOp.parameters.filter(
      (p: any) => p.in === "header" && p.name === "X-Workspace",
    );
    expect(workspaceHeaders).toHaveLength(1);
    expect(workspaceHeaders[0].example).toBe("override-val");

    expect(openapi["x-variables"].map((v: any) => v.key)).toEqual(
      expect.arrayContaining(["token", "base_url", "is_active", "tenant_id"]),
    );

    const yamlText = exportOpenApiYaml(collection, [templatedReq]);
    const fromYaml = parseImportPayload(yamlText).collections[0]!;
    expect(fromYaml.requests[0]?.url).toBe("{{base_url}}/v1/users/{userId}");
    expect(fromYaml.content.variables.map((v) => v.key)).toEqual(
      expect.arrayContaining(["token", "base_url", "is_active", "tenant_id"]),
    );
  });

  it("round-trips Tester native collection v1 export cleanly through parseImportPayload", () => {
    const exported = exportTesterCollection(collection, [templatedReq]);
    expect(exported.schema).toBe("tester_rs/collection/v1");
    const reparsed = parseImportPayload(JSON.stringify(exported)).collections[0]!;
    expect(reparsed.name).toBe("Accounts");
    expect(reparsed.content.auth).toMatchObject({ type: "bearer", token: "{{token}}" });
    expect(reparsed.content.variables.map((v) => v.key)).toEqual(
      expect.arrayContaining(["token", "base_url", "is_active", "tenant_id"]),
    );
    expect(reparsed.requests[0]).toMatchObject({
      name: "Get Tenant User",
      method: "GET",
      url: "{{base_url}}/v1/users/:userId?active={{is_active}}",
    });
    expect(reparsed.requests[0]?.data.follow_redirects).toBe(false);
    expect(reparsed.requests[0]?.data.tls_verify).toBe(false);
  });
});
