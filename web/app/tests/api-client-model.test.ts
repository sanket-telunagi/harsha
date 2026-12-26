import { describe, expect, it } from "bun:test";
import {
  generateK6Script,
  generateLoadRunnerScript,
  generateLoadScriptBundle,
  minifyBody,
  minifyJsonTemplate,
  toLoadRunnerParams,
  transpileScriptToLoadRunner,
} from "../src/features/api-client/load-generators";
import {
  analyzeSnippetVars,
  applyCookieJarUpdates,
  bulkTextToRows,
  formatJsonWithTemplates,
  getMatchingCookies,
  mergeCookieJarIntoHeaders,
  mergeParams,
  newDraft,
  parseCurl,
  parseFormRows,
  parseQuery,
  prettyFormatMarkup,
  resolveEffectiveRoute,
  resolveSnippetVariables,
  routeConfigToValue,
  rowsToBulkText,
  type StoredCookie,
  serializeFormRows,
  storeResponseCookies,
  toSnippet,
  unresolvedVariables,
  urlWithParams,
  valueToRequestRoutePatch,
  valueToRouteConfig,
} from "../src/features/api-client/model";

describe("query params", () => {
  it("round-trips the URL without re-encoding values or variables", () => {
    const url = "https://{{host}}/v1/items?q=a%20b&tag={{tag}}&flag#top";
    const params = parseQuery(url);
    expect(params).toEqual([
      { key: "q", value: "a%20b", enabled: true },
      { key: "tag", value: "{{tag}}", enabled: true },
      { key: "flag", value: "", enabled: true },
    ]);
    expect(urlWithParams(url, params)).toBe(url);
  });

  it("keeps disabled params out of the URL but in the table", () => {
    const merged = mergeParams("https://x.test/a?b=1", [
      { key: "off", value: "2", enabled: false },
    ]);
    expect(merged.map((p) => p.key)).toEqual(["b", "off"]);
    expect(urlWithParams("https://x.test/a?b=1", merged)).toBe("https://x.test/a?b=1");
  });

  it("converts rows to bulk edit text and parses bulk edit text back to rows", () => {
    const rows = [
      { key: "page", value: "2", enabled: true, description: null },
      { key: "filter", value: "active", enabled: false, description: "only active items" },
      { key: "limit", value: "50", enabled: true, description: null },
      { key: "flag", value: "", enabled: true, description: null },
    ];

    const bulk = rowsToBulkText(rows);
    expect(bulk).toBe("page:2\n//filter:active // only active items\nlimit:50\nflag:");

    const parsed = bulkTextToRows(bulk);
    expect(parsed).toEqual([
      { key: "page", value: "2", enabled: true, description: null },
      { key: "filter", value: "active", enabled: false, description: "only active items" },
      { key: "limit", value: "50", enabled: true, description: null },
      { key: "flag", value: "", enabled: true, description: null },
    ]);
  });

  it("parses query parameters with spaces and colons in value", () => {
    const text = "redirect_url: https://example.com/oauth?code=123\n// debug: true\nkey_only";
    const parsed = bulkTextToRows(text);
    expect(parsed).toEqual([
      {
        key: "redirect_url",
        value: "https://example.com/oauth?code=123",
        enabled: true,
        description: null,
      },
      { key: "debug", value: "true", enabled: false, description: null },
      { key: "key_only", value: "", enabled: true, description: null },
    ]);
  });
});

describe("parseCurl", () => {
  it("imports method, headers, bearer auth, JSON body and flags", () => {
    const tab = parseCurl(
      `curl -X PATCH 'https://api.test/v1/users/7?expand=1' \\\n  -H 'Authorization: Bearer abc.def' \\\n  -H "Content-Type: application/json" \\\n  --data-raw '{"name":"Ada"}' -k -L`,
    );
    expect(tab?.method).toBe("PATCH");
    expect(tab?.url).toBe("https://api.test/v1/users/7?expand=1");
    expect(tab?.data?.auth).toEqual({ type: "bearer", token: "abc.def" });
    expect(tab?.data?.headers).toEqual([
      { name: "Content-Type", value: "application/json", enabled: true },
    ]);
    expect(tab?.data?.body_type).toBe("json");
    expect(tab?.data?.body_content).toBe('{"name":"Ada"}');
    expect(tab?.data?.tls_verify).toBe(false);
    expect(tab?.data?.params).toEqual([{ key: "expand", value: "1", enabled: true }]);
  });

  it("defaults to POST with a form body when data looks urlencoded", () => {
    const tab = parseCurl("curl https://x.test/login -d user=ada -d pw=s3cret -u ada:pw");
    expect(tab?.method).toBe("POST");
    expect(tab?.data?.body_type).toBe("x-www-form-urlencoded");
    expect(parseFormRows(tab?.data?.body_content ?? null)).toEqual([
      { key: "user", value: "ada", enabled: true },
      { key: "pw", value: "s3cret", enabled: true },
    ]);
    expect(tab?.data?.auth).toEqual({ type: "basic", username: "ada", password: "pw" });
  });

  it("parses --data-raw @- <<EOF heredocs, <<'EOF', and ANSI-C strings", () => {
    const heredocCurl = [
      "curl -X POST https://api.test/graphql \\",
      "  -H 'Content-Type: application/json' \\",
      "  --data-raw @- <<EOF",
      "{",
      '  "query": "{ viewer { id } }"',
      "}",
      "EOF",
    ].join("\n");
    const tab = parseCurl(heredocCurl);
    expect(tab?.method).toBe("POST");
    expect(tab?.url).toBe("https://api.test/graphql");
    expect(tab?.data?.body_type).toBe("json");
    expect(tab?.data?.body_content).toBe('{\n  "query": "{ viewer { id } }"\n}');

    const quotedHeredoc = [
      "curl https://api.test/items -d @- <<'END_BODY'",
      "hello=world&foo=bar",
      "END_BODY",
    ].join("\n");
    const tab2 = parseCurl(quotedHeredoc);
    expect(tab2?.method).toBe("POST");
    expect(tab2?.data?.body_type).toBe("x-www-form-urlencoded");
    expect(parseFormRows(tab2?.data?.body_content ?? null)).toEqual([
      { key: "hello", value: "world", enabled: true },
      { key: "foo", value: "bar", enabled: true },
    ]);

    const ansiCCurl =
      "curl 'https://api.test/ansi' -H 'Content-Type: application/json' --data-raw $" +
      '\'{\\n  "msg": "hi\\nthere"\\n}\'';
    const tab3 = parseCurl(ansiCCurl);
    expect(tab3?.data?.body_type).toBe("json");
    expect(tab3?.data?.body_content).toBe('{\n  "msg": "hi\nthere"\n}');
  });

  it("rejects text that is not a curl command", () => {
    expect(parseCurl("wget https://x.test")).toBeNull();
    expect(parseCurl("curl -H 'A: b'")).toBeNull();
  });
});

describe("form rows", () => {
  it("serialises to the JSON row list the server expects", () => {
    const rows = [
      { key: "a", value: "1", enabled: true },
      { key: "b", value: "2", enabled: false },
    ];
    expect(parseFormRows(serializeFormRows(rows))).toEqual(rows);
  });
});

describe("toSnippet", () => {
  it("renders a curl command with auth and body", () => {
    const tab = newDraft({
      method: "POST",
      url: "https://x.test/items",
      data: {
        ...newDraft().data,
        auth: { type: "bearer", token: "{{token}}" },
        body_type: "json",
        body_content: '{"it\'s":1}',
      },
    });
    const curl = toSnippet(tab, "curl");
    expect(curl).toContain("curl -X POST 'https://x.test/items'");
    expect(curl).toContain("-H 'Authorization: Bearer {{token}}'");
    expect(curl).toContain("-H 'Content-Type: application/json'");
    expect(curl).toContain(`--data-raw '{"it'\\''s":1}'`);
  });

  it("adds api keys to the query when configured", () => {
    const tab = newDraft({
      url: "https://x.test/a",
      data: {
        ...newDraft().data,
        auth: { type: "api_key", key: "k", value: "v", add_to: "query" },
      },
    });
    expect(toSnippet(tab, "fetch")).toContain('fetch("https://x.test/a?k=v"');
  });

  it("normalizes missing scheme, inherits collection headers/auth, and supports PowerShell/compact/verbose/timeout", () => {
    const tab = newDraft({
      method: "POST",
      url: "api.example.com/orders",
      data: {
        ...newDraft().data,
        auth: { type: "inherit" },
        headers: [{ name: "X-Req", value: "1", enabled: true }],
        timeout_seconds: 15,
        body_type: "json",
        body_content: '{"a":1}',
      },
    });
    const col = {
      summary: {
        id: "c1",
        name: "Orders",
        description: null,
        owner: { id: "u1", full_name: "Ada" },
        team_id: null,
        team_access: "none" as const,
        access: "owner" as const,
        can_manage: true,
        revision: 1,
        request_count: 1,
        created_at: 0,
        updated_at: 0,
      },
      content: {
        folders: [],
        auth: { type: "bearer" as const, token: "{{col_token}}" },
        headers: [
          { name: "X-Col", value: "yes", enabled: true },
          { name: "X-Req", value: "override-me", enabled: true },
        ],
        variables: [],
      },
      requests: [],
    };
    const curl = toSnippet(tab, "curl", {
      collection: col,
      includeCollection: true,
      compact: true,
      verbose: true,
      includeTimeout: true,
    });
    expect(curl).toContain("curl -X POST 'https://api.example.com/orders'");
    expect(curl).toContain("-H 'X-Col: yes'");
    expect(curl).toContain("-H 'X-Req: 1'");
    expect(curl).not.toContain("override-me");
    expect(curl).toContain("-H 'Authorization: Bearer {{col_token}}'");
    expect(curl).toContain("-v");
    expect(curl).toContain("--max-time 15");
    expect(curl).not.toContain("\\\n");

    const ps = toSnippet(tab, "curl-ps", { collection: col, includeCollection: true });
    expect(ps).toContain('curl.exe -X POST "https://api.example.com/orders"');
    expect(ps).toContain("`\n  ");
    expect(ps).toContain('`\"a`\":1');
  });

  it("resolves non-secret variables securely without leaking secrets", () => {
    const col = {
      summary: {
        id: "c1",
        name: "Orders",
        description: null,
        owner: { id: "u1", full_name: "Ada" },
        team_id: null,
        team_access: "none" as const,
        access: "owner" as const,
        can_manage: true,
        revision: 1,
        request_count: 1,
        created_at: 0,
        updated_at: 0,
      },
      content: {
        folders: [],
        auth: { type: "none" as const },
        headers: [{ name: "X-Region", value: "{{region}}", enabled: true }],
        variables: [
          { key: "base_url", value: "https://col.test", enabled: true },
          { key: "region", value: "us-east-1", enabled: true },
          { key: "stage", value: "col", enabled: true },
          { key: "custom_secret", value: "col-should-not-leak", enabled: true },
        ],
      },
      requests: [],
    };
    const env = {
      summary: {
        id: "e1",
        name: "Prod",
        owner: { id: "u1", full_name: "Ada" },
        team_id: null,
        team_access: "none" as const,
        access: "owner" as const,
        can_manage: true,
        variable_count: 4,
        created_at: 0,
        updated_at: 0,
      },
      variables: [
        { key: "base_url", value: "https://env.test", secret: false, enabled: true },
        { key: "api_key", value: "super-secret-key", secret: false, enabled: true },
        { key: "custom_secret", value: "top-secret-flag", secret: true, enabled: true },
        { key: "stage", value: "env", secret: false, enabled: true },
      ],
    };
    const sessionVars = {
      stage: "session",
      password: "session-password-value",
      custom_secret: "session-should-not-leak",
    };
    const tab = newDraft({
      method: "POST",
      url: "{{base_url}}/{{stage}}/orders",
      data: {
        ...newDraft().data,
        headers: [
          { name: "X-Api-Key", value: "{{api_key}}", enabled: true },
          { name: "X-Custom", value: "{{custom_secret}}", enabled: true },
          { name: "X-Pass", value: "{{password}}", enabled: true },
        ],
        body_type: "json",
        body_content: '{"env":"{{stage}}"}',
      },
    });

    const summary = analyzeSnippetVars(tab, {
      collection: col,
      includeCollection: true,
      environment: env,
      sessionVars,
    });
    expect(summary.resolvedCount).toBe(3);
    expect(summary.maskedSecrets).toEqual(["api_key", "custom_secret", "password"]);

    const curl = toSnippet(tab, "curl", {
      collection: col,
      includeCollection: true,
      resolveVariables: true,
      environment: env,
      sessionVars,
    });
    expect(curl).toContain("https://env.test/session/orders");
    expect(curl).toContain("-H 'X-Region: us-east-1'");
    expect(curl).toContain(`--data-raw '{"env":"session"}'`);
    expect(curl).toContain("-H 'X-Api-Key: {{api_key}}'");
    expect(curl).toContain("-H 'X-Custom: {{custom_secret}}'");
    expect(curl).toContain("-H 'X-Pass: {{password}}'");
    expect(curl).not.toContain("super-secret-key");
    expect(curl).not.toContain("top-secret-flag");
    expect(curl).not.toContain("col-should-not-leak");
    expect(curl).not.toContain("session-should-not-leak");
    expect(curl).not.toContain("session-password-value");

    const single = resolveSnippetVariables("{{base_url}}?k={{api_key}}", { environment: env });
    expect(single.text).toBe("https://env.test?k={{api_key}}");
    expect(single.summary.maskedSecrets).toEqual(["api_key"]);
  });

  it("emits proxy and tunnel routing lines across snippet languages when includeProxy is enabled", () => {
    const col = {
      summary: {
        id: "c1",
        name: "Private",
        description: null,
        owner: { id: "u1", full_name: "Ada" },
        team_id: null,
        team_access: "none" as const,
        access: "owner" as const,
        can_manage: true,
        revision: 1,
        request_count: 1,
        created_at: 0,
        updated_at: 0,
      },
      content: {
        folders: [],
        auth: { type: "none" as const },
        headers: [],
        variables: [],
        route: { mode: "tunnel" as const, tunnel_id: "t1", tunnel_target_id: null },
      },
      requests: [],
    };
    const tunnelOptions = [
      { value: "tunnel:t1", label: "jump_host (SSH Tunnel)", group: "SSH Tunnels (Dynamic)" },
    ];
    const inheritedTab = newDraft({
      method: "GET",
      url: "https://internal.test/health",
      data: { ...newDraft().data, route_mode: "inherit", tunnel_id: null, tunnel_target_id: null },
    });

    const curl = toSnippet(inheritedTab, "curl", {
      collection: col,
      includeProxy: true,
      tunnelOptions,
    });
    expect(curl).toContain("# Proxy / SSH Tunnel: jump_host (SSH Tunnel) (inherited from collection)");
    expect(curl).toContain("--proxy 'socks5h://127.0.0.1:1080'");

    const ps = toSnippet(inheritedTab, "curl-ps", {
      collection: col,
      includeProxy: true,
      tunnelOptions,
    });
    expect(ps).toContain("# Proxy / SSH Tunnel: jump_host (SSH Tunnel) (inherited from collection)");
    expect(ps).toContain('--proxy "socks5h://127.0.0.1:1080"');

    const fetchCode = toSnippet(inheritedTab, "fetch", {
      collection: col,
      includeProxy: true,
      tunnelOptions,
    });
    expect(fetchCode).toContain("// Proxy / SSH Tunnel: jump_host (SSH Tunnel) (inherited from collection)");

    const python = toSnippet(inheritedTab, "python", {
      collection: col,
      includeProxy: true,
      tunnelOptions,
    });
    expect(python).toContain("# Proxy / SSH Tunnel: jump_host (SSH Tunnel) (inherited from collection)");
    expect(python).toContain('proxies={"http": "socks5h://127.0.0.1:1080", "https": "socks5h://127.0.0.1:1080"}');

    const httpie = toSnippet(inheritedTab, "httpie", {
      collection: col,
      includeProxy: true,
      tunnelOptions,
    });
    expect(httpie).toContain("# Proxy / SSH Tunnel: jump_host (SSH Tunnel) (inherited from collection)");
    expect(httpie).toContain("--proxy=http:http://127.0.0.1:8080 --proxy=https:http://127.0.0.1:8080");

    const directTab = newDraft({
      method: "GET",
      url: "https://public.test/ping",
      data: { ...newDraft().data, route_mode: "direct", tunnel_id: null, tunnel_target_id: null },
    });
    expect(toSnippet(directTab, "curl", { collection: col, includeProxy: true, tunnelOptions })).toContain(
      "# No proxy (Direct egress)",
    );
    expect(toSnippet(directTab, "fetch", { collection: col, includeProxy: true, tunnelOptions })).toContain(
      "// No proxy (Direct egress)",
    );
    expect(toSnippet(directTab, "curl", { collection: col, includeProxy: false, tunnelOptions })).not.toContain(
      "proxy",
    );
  });
});

describe("unresolvedVariables", () => {
  it("ignores dynamic and known variables", () => {
    const missing = unresolvedVariables(
      ["{{base}}/x?t={{$timestamp}}&u={{ user }}", "{{token}}"],
      new Set(["base"]),
    );
    expect(missing).toEqual(["user", "token"]);
  });
});

describe("scripts", () => {
  it("initializes empty draft with null scripts", () => {
    const draft = newDraft();
    expect(draft.data.pre_request_script).toBeNull();
    expect(draft.data.post_request_script).toBeNull();
  });

  it("retains pre and post request scripts when specified", () => {
    const draft = newDraft({
      data: {
        ...newDraft().data,
        pre_request_script: 'pm.environment.set("token", "123");',
        post_request_script: 'pm.test("Status 200", () => { pm.response.to.have.status(200); });',
      },
    });
    expect(draft.data.pre_request_script).toBe('pm.environment.set("token", "123");');
    expect(draft.data.post_request_script).toBe(
      'pm.test("Status 200", () => { pm.response.to.have.status(200); });',
    );
  });

  it("calculates reordered sequence array correctly", () => {
    const list = [
      { id: "req_1", sort_order: 0 },
      { id: "req_2", sort_order: 1 },
      { id: "req_3", sort_order: 2 },
    ];
    // Move req_3 before req_1
    const currentList = list.filter((r) => r.id !== "req_3");
    const targetIndex = currentList.findIndex((r) => r.id === "req_1");
    const updated = [
      ...currentList.slice(0, targetIndex),
      { id: "req_3", sort_order: 0 },
      ...currentList.slice(targetIndex),
    ].map((r, idx) => ({ ...r, sort_order: idx }));

    expect(updated.map((r) => r.id)).toEqual(["req_3", "req_1", "req_2"]);
    expect(updated[0]?.sort_order).toBe(0);
    expect(updated[1]?.sort_order).toBe(1);
    expect(updated[2]?.sort_order).toBe(2);
  });
});

describe("k6 load script generation & payload minification", () => {
  it("minifies JSON payloads including unquoted {{variables}} and form/urlencoded bodies", () => {
    expect(
      minifyJsonTemplate(
        '{\n  "id": {{userId}},\n  "note": "hello world",\n  "tags": [ "a", "b" ]\n}',
      ),
    ).toBe('{"id":{{userId}},"note":"hello world","tags":["a","b"]}');

    expect(
      minifyBody(
        "x-www-form-urlencoded",
        JSON.stringify([
          { key: "user", value: "{{name}}", enabled: true },
          { key: "skip", value: "1", enabled: false },
        ]),
      ),
    ).toBe("user={{name}}");
  });

  it("builds minified k6 PAYLOADS and a 4-tab bundle", () => {
    const req = {
      summary: {
        id: "r1",
        collection_id: "c1",
        owner_user_id: "u1",
        folder: null,
        name: "Create User",
        method: "POST" as const,
        url: "https://api.test/users",
        sort_order: 0,
        created_at: 0,
        updated_at: 0,
      },
      data: {
        ...newDraft().data,
        body_type: "json" as const,
        body_content: '{\n  "name": "Ada",\n  "id": {{nextId}}\n}',
      },
    };
    const k6 = generateK6Script("Users", [req]);
    expect(k6).toContain("const PAYLOADS = {");
    expect(k6).toContain('{\\"name\\":\\"Ada\\",\\"id\\":{{nextId}}}');
    expect(k6).not.toContain('{\\n  "name"');

    const bundle = generateLoadScriptBundle("Users", [req]);
    expect(Object.keys(bundle)).toEqual(["k6", "payloads", "jmeter", "loadrunner"]);
    expect(bundle.payloads.filename).toBe("users.payloads.json");
    expect(JSON.parse(bundle.payloads.content).requests["1_create_user"].name).toBe("Create User");
  });
});

describe("LoadRunner VuGen conversion", () => {
  it("maps {{variables}} to LoadRunner {parameters}", () => {
    expect(toLoadRunnerParams("https://{{host}}/v1/{{ id }}/items")).toBe(
      "https://{host}/v1/{id}/items",
    );
  });

  it("transpiles pm/pw set/get/unset and status assertions into valid C", () => {
    const pre = transpileScriptToLoadRunner(
      'pm.environment.set("token", "abc");\nconst t = pm.variables.get("token");\npm.env.unset("poll_attempt");',
      "pre",
    );
    expect(pre).toContain('lr_save_string("abc", "token");');
    expect(pre).toContain('/* [pre-request JS] const t = pm.variables.get("token"); */');
    expect(pre).toContain('lr_save_string("", "poll_attempt");');

    const post = transpileScriptToLoadRunner(
      'pm.test("Status code is 200", () => {\n  pm.expect(pm.response.code).to.equal(200);\n});',
      "post",
    );
    expect(post).toContain("HTTP_INFO_RETURN_CODE");
    expect(post).toContain("Expected HTTP 200, got %d");
  });

  it("emits retries, timeouts, transactions, pre/post scripts, and seeded params", () => {
    const getReq = {
      summary: {
        id: "r1",
        collection_id: "c1",
        owner_user_id: "u1",
        folder: null,
        name: "Get Order",
        method: "GET" as const,
        url: "https://{{base_url}}/orders/{{order_id}}",
        sort_order: 0,
        created_at: 0,
        updated_at: 0,
      },
      data: {
        ...newDraft().data,
        timeout_seconds: 45,
        follow_redirects: true,
        pre_request_script: 'pw.env.set("trace_id", "run-1");',
        post_request_script:
          'pw.test("Status code is 2xx", () => {\n  pw.expect(pw.response.status).toBeLevel2xx();\n});',
      },
    };
    const postReq = {
      summary: {
        ...getReq.summary,
        id: "r2",
        name: "Create Order",
        method: "POST" as const,
        url: "https://{{base_url}}/orders",
      },
      data: {
        ...newDraft().data,
        body_type: "json" as const,
        body_content: '{\n  "sku": "{{sku}}",\n  "qty": 1\n}',
        headers: [{ name: "Content-Type", value: "application/json", enabled: true }],
        auth: { type: "bearer" as const, token: "{{token}}" },
        timeout_seconds: 30,
        pre_request_script: null,
        post_request_script: null,
      },
    };

    const script = generateLoadRunnerScript("Orders", [getReq, postReq]);
    expect(script).toContain('#include "lrun.h"');
    expect(script).toContain('#include "web_api.h"');
    expect(script).toContain('web_set_max_html_param_len("65536");');
    expect(script).toContain("vuser_init()");
    expect(script).toContain("vuser_end()");
    expect(script).toContain('lr_save_string("CHANGE_ME", "base_url");');
    expect(script).toContain('lr_save_string("CHANGE_ME", "order_id");');
    expect(script).toContain('lr_save_string("CHANGE_ME", "sku");');
    expect(script).toContain('lr_save_string("CHANGE_ME", "token");');
    expect(script).toContain("https://{base_url}/orders/{order_id}");
    expect(script).toContain('web_set_timeouts("45000", "45000", "45000");');
    expect(script).toContain('web_set_max_retries("3");');
    expect(script).toContain('web_set_max_retries("0"); /* non-idempotent method');
    expect(script).toContain('lr_start_transaction("Get Order");');
    expect(script).toContain('lr_save_string("run-1", "trace_id");');
    expect(script).toContain("Expected HTTP 2xx, got %d");
    expect(script).toContain('Authorization", "Bearer {token}"');
    expect(script).toContain('"Body={\\"sku\\":\\"{sku}\\",\\"qty\\":1}",');
    expect(script).toContain("web_custom_request");
    expect(script).toContain("lr_end_transaction");
  });

  it("seeds non-secret values, dynamic built-ins, JSON correlations, binary/form bodies, and polling retries", () => {
    const submitReq = {
      summary: {
        id: "r_submit",
        collection_id: "c1",
        owner_user_id: "u1",
        folder: null,
        name: "Submit Job",
        method: "POST" as const,
        url: "https://{{host}}/jobs?req={{$guid}}&ts={{$timestamp}}",
        sort_order: 0,
        created_at: 0,
        updated_at: 0,
      },
      data: {
        ...newDraft().data,
        body_type: "binary" as const,
        body_content: "orders.csv",
        follow_redirects: false,
        post_request_script: `
          const res = pm.response.json();
          pm.environment.set("job_id", res.data.id);
        `,
      },
    };
    const pollReq = {
      summary: {
        id: "r_poll",
        collection_id: "c1",
        owner_user_id: "u1",
        folder: null,
        name: "Poll Job Status",
        method: "GET" as const,
        url: "https://{{host}}/jobs/{{job_id}}",
        sort_order: 1,
        created_at: 0,
        updated_at: 0,
      },
      data: {
        ...newDraft().data,
        post_request_script: `
          const body = pm.response.json();
          const attempt = Number(pm.environment.get("poll_attempt") || 0) + 1;
          if (body.status !== "COMPLETED" && attempt < 5) {
            pm.environment.set("poll_attempt", String(attempt));
            setTimeout(() => {}, 2000);
            pm.execution.setNextRequest("Poll Job Status");
          } else {
            pm.environment.unset("poll_attempt");
          }
        `,
      },
    };
    const formReq = {
      summary: {
        id: "r_form",
        collection_id: "c1",
        owner_user_id: "u1",
        folder: null,
        name: "Upload Meta",
        method: "POST" as const,
        url: "https://{{host}}/meta",
        sort_order: 2,
        created_at: 0,
        updated_at: 0,
      },
      data: {
        ...newDraft().data,
        body_type: "form-data" as const,
        body_content: JSON.stringify([{ key: "kind", value: "csv", enabled: true, type: "text" }]),
      },
    };

    const lr = generateLoadRunnerScript("Pipeline", [submitReq, pollReq, formReq], {
      host: "api.example.com",
    });
    // Non-secret variable seeded, while correlated job_id stays initialized by web_reg_save_param_json
    expect(lr).toContain('lr_save_string("api.example.com", "host");');
    expect(lr).not.toContain('lr_save_string("CHANGE_ME", "host")');
    // Dynamic built-ins initialized and substituted into request URLs
    expect(lr).toContain('web_save_timestamp_param("lr_timestamp", LAST);');
    expect(lr).toContain('lr_save_string("00000000-0000-4000-8000-000000000000", "lr_guid");');
    expect(lr).toContain("https://{host}/jobs?req={lr_guid}&ts={lr_timestamp}");
    // Redirects disabled + Binary BodyFilePath + Form ITEMDATA
    expect(lr).toContain('web_set_option("MaxRedirectionDepth", "0", LAST);');
    expect(lr).toContain('"BodyFilePath=./orders.csv"');
    expect(lr).toContain("web_submit_data");
    expect(lr).toContain('"Name=kind", "Value=csv", ENDITEM');
    // JSON correlation registered BEFORE web_custom_request
    const regIdx = lr.indexOf(
      'web_reg_save_param_json("ParamName=job_id", "QueryString=$.data.id"',
    );
    const reqIdx = lr.indexOf('web_custom_request("Submit Job"');
    expect(regIdx).toBeGreaterThan(-1);
    expect(reqIdx).toBeGreaterThan(regIdx);
    // Polling retry loop generated around Poll Job Status
    expect(lr).toContain("for (__attempt = 1; __attempt <= __max_attempts; __attempt++)");
    expect(lr).toContain("int __max_attempts = 5;");
    expect(lr).toContain("QueryString=$.status");
    expect(lr).toContain('strcmp(lr_eval_string("{__poll_status}"), "COMPLETED") == 0');
    expect(lr).toContain("lr_think_time(2);");

    // Verify k6 also seeds host, registers dynamic built-ins, correlates job_id, and generates polling loop
    const k6 = generateK6Script("Pipeline", [submitReq, pollReq], { host: "api.example.com" });
    expect(k6).toContain('"host": "api.example.com"');
    expect(k6).toContain('setVar(vars, "job_id"');
    expect(k6).toContain("for (let attempt = 1; attempt <= 5; attempt++)");
    expect(k6).toContain('body["status"] === "COMPLETED"');
    expect(k6).toContain("sleep(2);");
  });
});

describe("code formatting helpers", () => {
  it("formats JSON with unquoted {{variables}}, trailing commas, and comments", () => {
    const raw = `{"id":{{nextId}},"name":"{{user}}","items":[{{a}},{{nextId}},], // note\n}`;
    expect(formatJsonWithTemplates(raw)).toBe(
      `{\n  "id": {{nextId}},\n  "name": "{{user}}",\n  "items": [\n    {{a}},\n    {{nextId}}\n  ]\n}`,
    );
    expect(formatJsonWithTemplates("   ")).toBe("");
  });

  it("pretty-formats HTML and XML markup", () => {
    expect(prettyFormatMarkup("<root><item id='1'><name>Ada</name></item></root>")).toBe(
      `<root>\n  <item id='1'>\n    <name>Ada</name>\n  </item>\n</root>`,
    );
  });
});

describe("session cookie jar helpers", () => {
  it("stores Set-Cookie headers, scopes by domain/path/secure, and merges into Cookie header", () => {
    let jar: StoredCookie[] = [];
    jar = storeResponseCookies(
      jar,
      [
        { name: "Set-Cookie", value: "apmsessionid=abc123; Path=/; HttpOnly; Secure" },
        { name: "Set-Cookie", value: "dtCookie=xyz; Path=/; Domain=.example.com; Secure" },
        { name: "Set-Cookie", value: "evil=nope; Domain=other.com" },
        { name: "Set-Cookie", value: "scoped=1; Path=/e/tenant/rest" },
      ],
      "{{baseUrl}}/login",
      { baseUrl: "https://app.example.com/e/tenant" },
    );

    const restCookies = getMatchingCookies(jar, "{{baseUrl}}/rest/mda2", {
      baseUrl: "https://app.example.com/e/tenant",
    });
    expect(restCookies).toEqual({
      apmsessionid: "abc123",
      dtCookie: "xyz",
      scoped: "1",
    });

    // HTTP does not receive Secure cookies, and other hosts do not receive host-only cookies
    expect(getMatchingCookies(jar, "http://app.example.com/e/tenant/rest")).toEqual({
      scoped: "1",
    });
    expect(getMatchingCookies(jar, "https://other.org/")).toEqual({});

    // Max-Age=0 expires existing cookie
    jar = storeResponseCookies(
      jar,
      [{ name: "Set-Cookie", value: "apmsessionid=; Path=/; Max-Age=0" }],
      "https://app.example.com/e/tenant/logout",
    );
    expect(getMatchingCookies(jar, "https://app.example.com/e/tenant/rest")).toEqual({
      dtCookie: "xyz",
      scoped: "1",
    });

    // Explicit Cookie header overrides jar cookie of the same name while preserving others
    const merged = mergeCookieJarIntoHeaders(
      [{ name: "Cookie", value: "dtCookie=manual", enabled: true }],
      { dtCookie: "xyz", scoped: "1" },
    );
    expect(merged).toEqual([{ name: "Cookie", value: "dtCookie=manual; scoped=1", enabled: true }]);

    // pm.cookies.jar() unset removes matching cookie from jar
    jar = applyCookieJarUpdates(jar, { dtCookie: null }, "https://app.example.com/e/tenant");
    expect(getMatchingCookies(jar, "https://app.example.com/e/tenant/rest")).toEqual({
      scoped: "1",
    });
  });
});

describe("proxy / tunnel route inheritance", () => {
  it("resolves request -> collection -> direct precedence cleanly", () => {
    const colTunnel = {
      route: { mode: "tunnel" as const, tunnel_id: "tun_1", tunnel_target_id: null },
    };
    const colTarget = {
      route: { mode: "target" as const, tunnel_id: null, tunnel_target_id: "tgt_1" },
    };

    expect(
      resolveEffectiveRoute(
        { route_mode: "inherit", tunnel_id: null, tunnel_target_id: null },
        colTunnel,
      ),
    ).toEqual({
      selected: "inherit",
      value: "tunnel:tun_1",
      mode: "tunnel",
      tunnel_id: "tun_1",
      tunnel_target_id: null,
      inherited: true,
    });

    expect(
      resolveEffectiveRoute(
        { route_mode: null, tunnel_id: null, tunnel_target_id: null },
        colTarget,
      ),
    ).toEqual({
      selected: "inherit",
      value: "target:tgt_1",
      mode: "target",
      tunnel_id: null,
      tunnel_target_id: "tgt_1",
      inherited: true,
    });

    expect(
      resolveEffectiveRoute(
        { route_mode: "direct", tunnel_id: null, tunnel_target_id: null },
        colTunnel,
      ),
    ).toEqual({
      selected: "direct",
      value: "direct",
      mode: "direct",
      tunnel_id: null,
      tunnel_target_id: null,
      inherited: false,
    });

    expect(
      resolveEffectiveRoute(
        { route_mode: "tunnel", tunnel_id: "tun_req", tunnel_target_id: null },
        colTarget,
      ),
    ).toEqual({
      selected: "tunnel:tun_req",
      value: "tunnel:tun_req",
      mode: "tunnel",
      tunnel_id: "tun_req",
      tunnel_target_id: null,
      inherited: false,
    });

    expect(routeConfigToValue(valueToRouteConfig("tunnel:abc"))).toBe("tunnel:abc");
    expect(routeConfigToValue(valueToRouteConfig("target:xyz"))).toBe("target:xyz");
    expect(routeConfigToValue(valueToRouteConfig("direct"))).toBe("direct");
    expect(valueToRequestRoutePatch("inherit")).toEqual({
      route_mode: "inherit",
      tunnel_id: null,
      tunnel_target_id: null,
    });
    expect(valueToRequestRoutePatch("direct")).toEqual({
      route_mode: "direct",
      tunnel_id: null,
      tunnel_target_id: null,
    });
  });
});
