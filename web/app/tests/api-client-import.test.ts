import { describe, expect, it } from "bun:test";
import {
  mergeVariables,
  parseDotenv,
  parseEnvironmentFile,
} from "../src/features/api-client/environment-import";
import { parseImportPayload } from "../src/features/api-client/import-service";
import {
  applyQueryChanges,
  applyVariableChanges,
  variableTokens,
} from "../src/features/api-client/model";

describe("environment import", () => {
  it("reads a Postman environment and keeps its secret flags", () => {
    const [env] = parseEnvironmentFile(
      JSON.stringify({
        name: "Staging",
        _postman_variable_scope: "environment",
        values: [
          { key: "baseUrl", value: "https://staging.example", enabled: true },
          { key: "hidden", value: "PLACEHOLDER", type: "secret" },
          { key: "off", value: "x", enabled: false },
        ],
      }),
    );
    expect(env!.name).toBe("Staging");
    expect(env!.variables).toEqual([
      { key: "baseUrl", value: "https://staging.example", enabled: true, secret: false },
      { key: "hidden", value: "PLACEHOLDER", enabled: true, secret: true },
      { key: "off", value: "x", enabled: false, secret: false },
    ]);
  });

  it("reads Postman globals, Insomnia, Hoppscotch and plain JSON", () => {
    expect(
      parseEnvironmentFile(
        JSON.stringify({ _postman_variable_scope: "globals", values: [{ key: "a", value: 1 }] }),
      )[0]!.name,
    ).toBe("Postman globals");

    const insomnia = parseEnvironmentFile(
      JSON.stringify({
        _type: "export",
        resources: [
          { _type: "environment", name: "Base", data: { host: "h", nested: { a: 1 } } },
          { _type: "environment", name: "Private", data: { k: "v" }, isPrivate: true },
          { _type: "request", name: "ignored" },
        ],
      }),
    );
    expect(insomnia.map((e) => e.name)).toEqual(["Base", "Private"]);
    expect(insomnia[0]!.variables[1]!.value).toBe('{"a":1}');
    expect(insomnia[1]!.variables[0]!.secret).toBe(true);

    const hopp = parseEnvironmentFile(
      JSON.stringify([{ name: "Hopp", variables: [{ key: "x", value: "1", secret: true }] }]),
    );
    expect(hopp[0]!.variables[0]).toEqual({ key: "x", value: "1", enabled: true, secret: true });

    const plain = parseEnvironmentFile('{"host":"example.com","port":8080}', "local.json");
    expect(plain[0]!.name).toBe("local");
    expect(plain[0]!.variables.map((v) => [v.key, v.value])).toEqual([
      ["host", "example.com"],
      ["port", "8080"],
    ]);
  });

  it("parses .env files and marks credential-looking keys secret", () => {
    expect(
      parseDotenv(
        [
          "# comment",
          "export BASE_URL=https://api.example # trailing",
          'API_KEY="PLACEHOLDER"',
          "MULTI='line1",
          "line2'",
          "",
          "not a pair",
        ].join("\n"),
      ),
    ).toEqual([
      { key: "BASE_URL", value: "https://api.example" },
      { key: "API_KEY", value: "PLACEHOLDER" },
      { key: "MULTI", value: "line1\nline2" },
    ]);

    const [env] = parseEnvironmentFile("BASE_URL=x\nAUTH_TOKEN=y\nDB_PASSWORD=z", "dev.env");
    expect(env!.name).toBe("dev");
    expect(env!.variables.map((v) => [v.key, v.secret])).toEqual([
      ["BASE_URL", false],
      ["AUTH_TOKEN", true],
      ["DB_PASSWORD", true],
    ]);
  });

  it("drops dangerous or malformed keys and rejects empty files", () => {
    const [env] = parseEnvironmentFile(
      '{"__proto__":"x","constructor":"y","with space":"z","{{x}}":"w","ok":"1"}',
    );
    expect(env!.variables.map((v) => v.key)).toEqual(["ok"]);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(() => parseEnvironmentFile("   ")).toThrow("empty");
    expect(() => parseEnvironmentFile("{nope")).toThrow("valid JSON");
    expect(() => parseEnvironmentFile("# only comments")).toThrow("No variables");
  });

  it("merges into an existing environment, keeping secret flags", () => {
    expect(
      mergeVariables(
        [
          { key: "a", value: "1", enabled: true, secret: true },
          { key: "b", value: "2", enabled: true, secret: false },
        ],
        [
          { key: "a", value: "new", enabled: true, secret: false },
          { key: "c", value: "3", enabled: true, secret: false },
        ],
      ),
    ).toEqual([
      { key: "a", value: "new", enabled: true, secret: true },
      { key: "b", value: "2", enabled: true, secret: false },
      { key: "c", value: "3", enabled: true, secret: false },
    ]);
  });

  it("auto-detects environment files dropped on the collection importer", () => {
    const result = parseImportPayload(
      JSON.stringify({ name: "Hopp", variables: [{ key: "x", value: "1" }] }),
    );
    expect(result.collections).toEqual([]);
    expect(result.environments?.[0]?.name).toBe("Hopp");
  });
});

describe("collection import scripts", () => {
  const event = (listen: string, exec: string[] | string) => ({ listen, script: { exec } });

  it("folds Postman collection, folder and request scripts in run order", () => {
    const { collections } = parseImportPayload(
      JSON.stringify({
        info: {
          name: "C",
          schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
        event: [event("prerequest", ["// collection pre"]), event("test", "// collection test")],
        item: [
          {
            name: "Folder",
            event: [event("prerequest", ["// folder pre"])],
            item: [
              {
                name: "Login",
                event: [
                  event("prerequest", ["// request pre", "pm.variables.set('a', 1);"]),
                  event("test", ["pm.environment.set('token', pm.response.json().token);"]),
                  { listen: "test", disabled: true, script: { exec: ["// disabled"] } },
                ],
                request: { method: "POST", url: "{{base}}/login" },
              },
            ],
          },
          { name: "Plain", request: { method: "GET", url: "{{base}}/plain" } },
        ],
      }),
    );
    const [login, plain] = collections[0]!.requests;
    expect(login!.data.pre_request_script).toBe(
      "// collection pre\n\n// folder pre\n\n// request pre\npm.variables.set('a', 1);",
    );
    expect(login!.data.post_request_script).toBe(
      "// collection test\n\npm.environment.set('token', pm.response.json().token);",
    );
    expect(plain!.data.pre_request_script).toBe("// collection pre");
    expect(plain!.data.auth).toEqual({ type: "inherit" });
  });

  it("imports Hoppscotch and Insomnia scripts", () => {
    const hopp = parseImportPayload(
      JSON.stringify({
        v: 2,
        name: "H",
        folders: [],
        requests: [
          {
            name: "r",
            method: "GET",
            endpoint: "https://x",
            preRequestScript: "pw.env.set('a','1')",
            testScript: "pw.test('ok', () => {})",
          },
        ],
      }),
    );
    expect(hopp.collections[0]!.requests[0]!.data.pre_request_script).toBe("pw.env.set('a','1')");
    expect(hopp.collections[0]!.requests[0]!.data.post_request_script).toBe(
      "pw.test('ok', () => {})",
    );

    const inso = parseImportPayload(
      JSON.stringify({
        __export_format: 4,
        resources: [
          { _type: "workspace", _id: "wrk", name: "W" },
          {
            _type: "request_group",
            _id: "fld",
            parentId: "wrk",
            name: "F",
            preRequestScript: "// folder",
          },
          {
            _type: "request",
            _id: "req",
            parentId: "fld",
            name: "R",
            method: "GET",
            url: "https://x",
            preRequestScript: "// own",
            afterResponseScript: "insomnia.test('t', () => {})",
          },
        ],
      }),
    );
    const req = inso.collections[0]!.requests[0]!;
    expect(req.data.pre_request_script).toBe("// folder\n\n// own");
    expect(req.data.post_request_script).toBe("insomnia.test('t', () => {})");
  });
});

import { parseBinaryMeta, parseFormRows } from "../src/features/api-client/model";

describe("script variable helpers", () => {
  it("applies changes in place, removes unsets and appends new keys", () => {
    const rows = [
      { key: "a", value: "1", secret: true },
      { key: "b", value: "2", secret: false },
    ];
    expect(
      applyVariableChanges(rows, { a: "new", b: null, c: "3" }, (key, value) => ({
        key,
        value,
        secret: false,
      })),
    ).toEqual([
      { key: "a", value: "new", secret: true },
      { key: "c", value: "3", secret: false },
    ]);
  });

  it("applies pre-request query changes to the URL", () => {
    expect(
      applyQueryChanges("https://x/{{p}}?limit=5&keep=1#h", {
        page: "2",
        limit: null,
        keep: "a b",
      }),
    ).toBe("https://x/{{p}}?keep=a%20b&page=2#h");
    expect(applyQueryChanges("https://x?q={{v}}", {})).toBe("https://x?q={{v}}");
  });

  it("tokenizes variables with offsets", () => {
    expect(variableTokens("a{{ x }}b{{$guid}}")).toEqual([
      { kind: "text", text: "a" },
      { kind: "variable", text: "{{ x }}", name: "x", start: 1, end: 8 },
      { kind: "text", text: "b" },
      { kind: "variable", text: "{{$guid}}", name: "$guid", start: 9, end: 18 },
    ]);
  });
});

describe("Postman compatibility (binary, form-data files, v2.0 auth, url object)", () => {
  it("imports Postman binary file mode, formdata file rows, graphql, v2.0 auth and object URLs", () => {
    const result = parseImportPayload(
      JSON.stringify({
        info: {
          name: "Postman Files",
          schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
        item: [
          {
            name: "Binary Upload",
            protocolProfileBehavior: { followRedirects: false, strictSSL: false },
            request: {
              method: "PUT",
              header: [{ key: "Content-Type", value: "application/pdf" }],
              url: {
                protocol: "https",
                host: ["files", "example", "com"],
                path: ["v1", "upload"],
                query: [{ key: "overwrite", value: "true" }],
              },
              auth: { type: "bearer", bearer: { token: "v20-token" } },
              body: {
                mode: "file",
                file: { src: "/Users/ada/docs/report.pdf" },
              },
            },
          },
          {
            name: "Multipart Upload",
            request: {
              method: "POST",
              url: "https://files.example.com/multipart",
              body: {
                mode: "formdata",
                formdata: [
                  { key: "label", value: "hero", type: "text" },
                  {
                    key: "image",
                    type: "file",
                    src: ["/tmp/photo.png"],
                    contentType: "image/png",
                  },
                ],
              },
            },
          },
          {
            name: "GraphQL Query",
            request: {
              method: "POST",
              url: "https://files.example.com/graphql",
              body: {
                mode: "graphql",
                graphql: { query: "{ viewer { id } }", variables: '{"limit": 5}' },
              },
            },
          },
        ],
      }),
    );

    const reqs = result.collections[0]!.requests;
    expect(reqs[0]!.url).toBe("https://files.example.com/v1/upload?overwrite=true");
    expect(reqs[0]!.data.auth).toEqual({ type: "bearer", token: "v20-token" });
    expect(reqs[0]!.data.follow_redirects).toBe(false);
    expect(reqs[0]!.data.tls_verify).toBe(false);
    expect(reqs[0]!.data.body_type).toBe("binary");
    expect(parseBinaryMeta(reqs[0]!.data.body_content)).toMatchObject({
      filename: "report.pdf",
      mime_type: "application/pdf",
      src: "/Users/ada/docs/report.pdf",
    });

    expect(reqs[1]!.data.body_type).toBe("form-data");
    expect(parseFormRows(reqs[1]!.data.body_content)).toEqual([
      { key: "label", value: "hero", enabled: true },
      {
        key: "image",
        value: "photo.png",
        enabled: true,
        type: "file",
        src: "/tmp/photo.png",
        content_type: "image/png",
      },
    ]);

    expect(reqs[2]!.data.body_type).toBe("json");
    expect(JSON.parse(reqs[2]!.data.body_content!)).toEqual({
      query: "{ viewer { id } }",
      variables: { limit: 5 },
    });
  });
});
