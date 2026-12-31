import { describe, expect, test } from "bun:test";
import { emptyData, newDraft, type SnippetLang, toSnippet } from "../src/features/api-client/model";

const ALL_LANGS: SnippetLang[] = [
  "curl",
  "curl-ps",
  "fetch",
  "axios",
  "python",
  "httpx",
  "go",
  "rust",
  "httpie",
];

describe("toSnippet code generation across all languages", () => {
  test("generates non-empty snippets for POST JSON with custom headers and timeout", () => {
    const tab = newDraft({
      method: "POST",
      url: "https://api.example.com/v1/items",
      data: {
        ...emptyData(),
        headers: [
          { name: "Content-Type", value: "application/json", enabled: true },
          { name: "X-Custom", value: "hello", enabled: true },
        ],
        body_type: "json",
        body: '{"name":"widget"}',
        timeout_seconds: 15,
        follow_redirects: true,
        tls_verify: true,
      },
    });

    for (const lang of ALL_LANGS) {
      const code = toSnippet(tab, lang, { includeTimeout: true });
      expect(code.length).toBeGreaterThan(20);
      expect(code).toContain("https://api.example.com/v1/items");
      expect(code).toContain("X-Custom");
      expect(code).toContain("hello");
    }

    expect(toSnippet(tab, "axios", { includeTimeout: true })).toContain('import axios from "axios"');
    expect(toSnippet(tab, "axios", { includeTimeout: true })).toContain("timeout: 15000");

    expect(toSnippet(tab, "httpx", { includeTimeout: true })).toContain("import httpx");
    expect(toSnippet(tab, "httpx", { includeTimeout: true })).toContain("httpx.Client(");
    expect(toSnippet(tab, "httpx", { includeTimeout: true })).toContain("timeout=15");

    expect(toSnippet(tab, "go", { includeTimeout: true })).toContain("http.NewRequest");
    expect(toSnippet(tab, "go", { includeTimeout: true })).toContain("15 * time.Second");

    expect(toSnippet(tab, "rust", { includeTimeout: true })).toContain("reqwest::blocking::Client");
    expect(toSnippet(tab, "rust", { includeTimeout: true })).toContain("Duration::from_secs(15)");
  });

  test("handles TLS disable and redirect options properly for new targets", () => {
    const tab = newDraft({
      method: "GET",
      url: "https://internal.local/health",
      data: {
        ...emptyData(),
        tls_verify: false,
        follow_redirects: false,
      },
    });

    expect(toSnippet(tab, "axios")).toContain("maxRedirects: 0");
    expect(toSnippet(tab, "httpx")).toContain("verify=False");
    expect(toSnippet(tab, "httpx")).toContain("follow_redirects=False");
    expect(toSnippet(tab, "rust")).toContain("danger_accept_invalid_certs(true)");
  });
});
