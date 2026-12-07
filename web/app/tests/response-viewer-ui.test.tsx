import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import {
  formatJsonPath,
  MarimoJsonViewer,
} from "../src/features/api-client/components/marimo-json-viewer";
import {
  formatNetworkLogText,
  maskHeaderValue,
  ResponseTimeline,
} from "../src/features/api-client/components/response-timeline";
import type { TimelineEntry } from "../src/features/api-client/model";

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
