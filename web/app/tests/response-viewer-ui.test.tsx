import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import {
  collectMatchingPaths,
  formatJsonPath,
  MarimoJsonViewer,
} from "../src/features/api-client/components/marimo-json-viewer";
import {
  formatNetworkLogText,
  maskHeaderValue,
  ResponseTimeline,
} from "../src/features/api-client/components/response-timeline";
import { detectDefaultFormat, languageFor, type TimelineEntry } from "../src/features/api-client/model";

describe("MarimoJsonViewer & JSONPath formatting", () => {
  test("formats clean JSONPath for identifiers, special header keys, and array indices", () => {
    expect(formatJsonPath("$", "method")).toBe("$.method");
    expect(formatJsonPath("$.headers", "x-country")).toBe('$.headers["x-country"]');
    expect(formatJsonPath("$.items", 0)).toBe("$.items[0]");
  });

  test("renders compact Marimo item counts, keys, values, and JSONPath chips", () => {
    const sample = {
      method: "GET",
      args: {},
      headers: {
        "x-country": "IN",
        host: "echo.hoppscotch.io",
      },
      isBase64Encoded: true,
    };

    const html = renderToString(<MarimoJsonViewer data={sample} />);
    expect(html).toContain("4 Items");
    expect(html).toContain("2 Items");
    expect(html).toContain("$.headers[&quot;x-country&quot;]");
    expect(html).toContain("$.headers.host");
    expect(html).toContain("Filter keys or values");
  });

  test("filters large 5000-row payloads quickly and paginates broad matches in DOM", () => {
    const items = Array.from({ length: 5000 }, (_, i) => ({
      id: i,
      name: `order-${i}`,
      status: i === 4999 ? "target_completed" : "pending",
    }));
    const t0 = performance.now();
    const res = collectMatchingPaths({ items }, "target_completed");
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(250);
    expect(res.directHits).toBe(1);
    expect(res.matches.has("$")).toBe(true);
    expect(res.matches.has("$.items")).toBe(true);
    expect(res.matches.has("$.items[4999].status")).toBe(true);
    expect(res.truncated).toBe(false);
  });
});

describe("ResponseTimeline & Network log formatting", () => {
  test("renders empty timeline placeholder cleanly", () => {
    const html = renderToString(<ResponseTimeline entries={[]} />);
    expect(html).toContain("No timeline entries for this request tab yet.");
  });

  test("formats Bruno-style chronological Network diagnostic log with secret header masking", () => {
    const entry: TimelineEntry = {
      id: "tl-1",
      timestamp: Date.UTC(2026, 11, 7, 14, 24, 31, 758),
      method: "GET",
      url: "https://echo.hoppscotch.io/",
      resolvedUrl: "https://echo.hoppscotch.io/",
      requestName: "Echo Test",
      routeLabel: "Direct (Server egress)",
      tlsVerify: true,
      followRedirects: true,
      timeoutSeconds: 30,
      requestHeaders: [
        { name: "Accept", value: "application/json", enabled: true },
        { name: "Authorization", value: "Bearer super-secret-token-1234", enabled: true },
      ],
      requestBody: null,
      requestBodyType: "none",
      status: 200,
      statusText: "OK",
      durationMs: 142,
      sizeBytes: 1380,
      redirected: false,
      responseHeaders: [{ name: "content-type", value: "application/json" }],
      responseBody: '{"ok":true}',
      isBinary: false,
      error: null,
      errorCode: null,
    };

    const log = formatNetworkLogText(entry);
    expect(log).toContain("Preparing request to https://echo.hoppscotch.io/");
    expect(log).toContain("Current time is 2026-12-07T14:24:31.758Z");
    expect(log).toContain("Route mode: Direct (Server egress)");
    expect(log).toContain("SSL/TLS validation: enabled");
    expect(log).toContain("Target endpoint: echo.hoppscotch.io:443 (HTTPS)");
    expect(log).toContain("HTTP/1.1 200 OK");
    expect(log).toContain("content-type: application/json");
    expect(log).not.toContain("super-secret-token-1234");
    expect(log).toContain("Bearer ••••1234");
    expect(maskHeaderValue("x-api-key", "abcdefghijk")).toBe("abcd••••hijk");
  });
});

describe("Dynamic response format & 502 HTML detection", () => {
  test("auto-identifies HTML 502 error pages even when Content-Type is missing or application/json", () => {
    const html502 = "<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>";
    expect(detectDefaultFormat("text/html; charset=utf-8", html502, false)).toBe("html");
    expect(detectDefaultFormat("application/json", html502, false)).toBe("html");
    expect(detectDefaultFormat("", html502, false)).toBe("html");
    expect(languageFor("application/json", html502)).toBe("html");

    expect(detectDefaultFormat("text/plain", '{"ok":true}', false)).toBe("json");
    expect(detectDefaultFormat("application/xml", "<error><code>502</code></error>", false)).toBe("xml");
    expect(detectDefaultFormat("application/json", "upstream timeout", false)).toBe("raw");
  });

  test("api client preserves 502 HTML body and extracts readable error instead of failing JSON parse", async () => {
    const { ApiError, post } = await import("../src/api/client");
    const originalFetch = globalThis.fetch;
    const html502 = "<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>";
    globalThis.fetch = (async () =>
      new Response(html502, {
        status: 502,
        statusText: "Bad Gateway",
        headers: { "content-type": "text/html; charset=utf-8" },
      })) as unknown as typeof fetch;

    try {
      let caught: unknown = null;
      try {
        await post("/api/api-client/send", { method: "GET", url: "https://slow.example" });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      const apiErr = caught as InstanceType<typeof ApiError>;
      expect(apiErr.status).toBe(502);
      expect(apiErr.message).toBe("502 Bad Gateway");
      expect(apiErr.details?.statusText).toBe("Bad Gateway");
      expect(apiErr.details?.body).toBe(html502);
      expect(apiErr.details?.contentType).toContain("text/html");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
