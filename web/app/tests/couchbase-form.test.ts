import { describe, expect, test } from "bun:test";
import {
  applyFix,
  buildConfig,
  emptyRoute,
  type FormState,
  fromDrafts,
  parseAddress,
  type RouteDraft,
  routesFromConnectionString,
  routeWarning,
  sameNodeAnalytics,
  serviceUrl,
  targetWarning,
  toDrafts,
  usesSameNodes,
  validateForm,
} from "../src/features/databases/couchbase-form";

function direct(url: string, label = ""): RouteDraft {
  return { ...emptyRoute(), url, label };
}

function form(patch: Partial<FormState> = {}): FormState {
  return {
    name: "Orders",
    username: "Administrator",
    password: "secret",
    editing: false,
    bucket: "",
    scope: "",
    readonly: true,
    queryRoutes: [direct("cb1.internal")],
    analyticsEnabled: false,
    analyticsSameNodes: true,
    analyticsRoutes: [emptyRoute()],
    strategy: "fastest",
    consistency: "not_bounded",
    parallelism: "",
    timeoutSeconds: "30",
    tlsVerify: true,
    caCertificate: "",
    ...patch,
  };
}

const target = {
  id: "t1",
  name: "ssh",
  environment: "",
  protocol: "http",
  access: "read" as const,
  state: "ready",
  targetHost: "10.0.0.5",
  targetPort: 22,
};

describe("parseAddress", () => {
  test("defaults scheme and service port", () => {
    expect(parseAddress("cb1.internal", "query")).toEqual({
      ok: true,
      address: {
        scheme: "http",
        host: "cb1.internal",
        port: 8093,
        basePath: "",
        servicePath: null,
      },
    });
    const analytics = parseAddress("https://cb1.internal", "analytics");
    expect(analytics.ok && analytics.address.port).toBe(18095);
  });

  test("keeps explicit ports, including 80", () => {
    const result = parseAddress("http://lb.internal:80", "query");
    expect(result.ok && result.address.port).toBe(80);
  });

  test("strips the service path and accepts IPv6", () => {
    const result = parseAddress("https://[fd00::5]:18093/query/service/", "query");
    expect(result.ok && result.address).toEqual({
      scheme: "https",
      host: "fd00::5",
      port: 18093,
      basePath: "",
      servicePath: "query",
    });
    expect(result.ok && serviceUrl(result.address, "query")).toBe(
      "https://[fd00::5]:18093/query/service",
    );
  });

  test("keeps a proxy prefix and defaults its port to 443 or 80", () => {
    for (const raw of [
      "https://cb.example.com/_p/query",
      "https://cb.example.com:443/_p/query/query/service",
    ]) {
      const result = parseAddress(raw, "query");
      expect(result.ok && serviceUrl(result.address, "query")).toBe(
        "https://cb.example.com:443/_p/query/query/service",
      );
    }
    const plain = parseAddress("http://cb.example.com/couchbase", "query");
    expect(plain.ok && plain.address.port).toBe(80);
    const console = parseAddress("https://cb1:18091/_p/query", "query");
    expect(console.ok && console.address.port).toBe(18091);
  });

  test("rejects what the server rejects", () => {
    expect(parseAddress("", "query").ok).toBe(false);
    expect(parseAddress("ftp://cb1", "query").ok).toBe(false);
    expect(parseAddress("http://user:pw@cb1", "query").ok).toBe(false);
    expect(parseAddress("http://cb1/_p/../admin", "query").ok).toBe(false);
    expect(parseAddress("http://cb1/_p//query", "query").ok).toBe(false);
    expect(parseAddress("http://cb1?x=1", "query").ok).toBe(false);
    expect(parseAddress("cb1:", "query").ok).toBe(false);
    expect(parseAddress("cb1:70000", "query").ok).toBe(false);
  });

  test("points connection strings at the paste helper", () => {
    const result = parseAddress("couchbase://cb1", "query");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain("connection string");
  });
});

describe("routeWarning", () => {
  const warn = (url: string, service: "query" | "analytics" = "query") => {
    const parsed = parseAddress(url, service);
    if (!parsed.ok) throw new Error(parsed.message);
    return routeWarning(service, parsed.address);
  };

  test("is quiet for the right port or a proxy path", () => {
    expect(warn("cb1")).toBeNull();
    expect(warn("https://cb1:18093")).toBeNull();
    expect(warn("cb1:30093")).toBeNull();
    expect(warn("cb1", "analytics")).toBeNull();
    expect(warn("https://cb1:18091/_p/query")).toBeNull();
    expect(warn("https://cb.example.com/_p/cbas", "analytics")).toBeNull();
  });

  test("offers the Query port or the console proxy for port 8091", () => {
    const warning = warn("http://cb1:8091");
    expect(warning?.message).toContain("Cluster Manager");
    expect(warning?.fixes).toEqual([
      { label: "Use port 8093", scheme: "http", port: 8093 },
      { label: "Add /_p/query", basePath: "/_p/query" },
    ]);
    const [usePort, addProxy] = warning?.fixes ?? [];
    if (usePort) expect(applyFix("http://cb1:8091", "query", usePort)).toBe("http://cb1:8093");
    if (addProxy) {
      expect(applyFix("http://cb1:8091", "query", addProxy)).toBe("http://cb1:8091/_p/query");
    }
  });

  test("keeps TLS when fixing a TLS port", () => {
    expect(warn("https://cb1:18091")?.fixes?.[0]).toEqual({
      label: "Use port 18093",
      scheme: "https",
      port: 18093,
    });
  });

  test("catches swapped services, paths, and scheme mismatches", () => {
    expect(warn("cb1:8095")?.message).toContain("Analytics");
    expect(warn("cb1:8093", "analytics")?.message).toContain("Query");
    expect(warn("http://cb1:18093")?.fixes).toEqual([{ label: "Use https", scheme: "https" }]);
    expect(warn("https://cb1:8093")?.fixes).toEqual([{ label: "Use https on 18093", port: 18093 }]);
    expect(warn("cb1:22")?.message).toContain("SSH");
    const swapped = warn("https://cb.example.com/_p/cbas");
    expect(swapped?.fixes).toEqual([{ label: "Use /_p/query", basePath: "/_p/query" }]);
    expect(warn("https://cb.example.com/ui/index.html")?.fixes?.[0]?.basePath).toBe("/_p/query");
  });

  test("checks tunnel targets by their port and the route's path", () => {
    expect(targetWarning("query", target, "")?.message).toContain("Edit the target in Tunnels");
    expect(targetWarning("query", { ...target, targetPort: 8093 }, "")).toBeNull();
    const console = { ...target, protocol: "https", targetPort: 18091 };
    expect(targetWarning("query", console, "")?.fixes).toEqual([
      { label: "Add /_p/query", basePath: "/_p/query" },
    ]);
    expect(targetWarning("query", console, "/_p/query")).toBeNull();
  });
});

describe("routesFromConnectionString", () => {
  test("ignores data-service ports in couchbase:// strings", () => {
    expect(routesFromConnectionString("couchbase://cb1:11210,cb2", "query")).toEqual([
      { kind: "direct", url: "http://cb1:8093", label: "" },
      { kind: "direct", url: "http://cb2:8093", label: "" },
    ]);
    expect(routesFromConnectionString("couchbases://cb1?network=external", "analytics")).toEqual([
      { kind: "direct", url: "https://cb1:18095", label: "" },
    ]);
  });

  test("drops the Web Console page from copied browser URLs", () => {
    expect(routesFromConnectionString("http://cb1:8091/ui/index.html", "query")).toEqual([
      { kind: "direct", url: "http://cb1:8093", label: "" },
    ]);
  });

  test("maps console proxy URLs to each service's proxy path", () => {
    const url = "https://cb.example.com/_p/query/query/service";
    expect(routesFromConnectionString(url, "query")?.[0]?.url).toBe(
      "https://cb.example.com:443/_p/query",
    );
    expect(routesFromConnectionString(url, "analytics")?.[0]?.url).toBe(
      "https://cb.example.com:443/_p/cbas",
    );
  });

  test("uses the service path to place a custom port", () => {
    const url = "https://nat.example:30095/analytics/service";
    expect(routesFromConnectionString(url, "analytics")?.[0]?.url).toBe(
      "https://nat.example:30095",
    );
    expect(routesFromConnectionString(url, "query")?.[0]?.url).toBe("https://nat.example:18093");
  });

  test("keeps a custom Query port for Query only", () => {
    expect(routesFromConnectionString("http://nat.example:30093", "query")?.[0]?.url).toBe(
      "http://nat.example:30093",
    );
    expect(routesFromConnectionString("http://nat.example:30093", "analytics")?.[0]?.url).toBe(
      "http://nat.example:8095",
    );
  });

  test("rejects other text", () => {
    expect(routesFromConnectionString("cb1.internal", "query")).toBeNull();
    expect(routesFromConnectionString("couchbase://", "query")).toBeNull();
  });
});

describe("drafts", () => {
  test("direct routes carry the prefix in the address; tunnel routes keep a path", () => {
    const drafts = toDrafts([
      { kind: "direct", url: "https://cb.example.com:443", path: "/_p/query", label: "" },
      { kind: "tunnel", targetId: "t1", path: "/_p/query", label: "" },
    ]);
    expect(drafts[0]?.url).toBe("https://cb.example.com:443/_p/query");
    expect(fromDrafts(drafts)).toEqual([
      { kind: "direct", url: "https://cb.example.com:443/_p/query", label: "" },
      { kind: "tunnel", targetId: "t1", path: "/_p/query", label: "" },
    ]);
  });
});

describe("same-node analytics", () => {
  test("moves every direct node to the Analytics port", () => {
    expect(sameNodeAnalytics([direct("cb1"), direct("https://cb2:18093", "B")])).toEqual([
      { kind: "direct", url: "http://cb1:8095", label: "" },
      { kind: "direct", url: "https://cb2:18095", label: "B" },
    ]);
  });

  test("follows proxies: console path swaps, other prefixes and ports stay", () => {
    expect(
      sameNodeAnalytics([
        direct("https://cb.example.com/_p/query"),
        direct("https://ingress.example.com:443"),
        direct("https://gw.example.com/couchbase"),
      ])?.map((route) => route.url),
    ).toEqual([
      "https://cb.example.com:443/_p/cbas",
      "https://ingress.example.com:443",
      "https://gw.example.com:443/couchbase",
    ]);
  });

  test("cannot derive from tunnel routes or bad addresses", () => {
    expect(sameNodeAnalytics([{ ...emptyRoute("tunnel"), targetId: "t1" }])).toBeNull();
    expect(sameNodeAnalytics([direct("ftp://cb1")])).toBeNull();
  });

  test("recognises saved configs that used the same nodes", () => {
    const query = [{ kind: "direct" as const, url: "http://cb1:8093", label: "" }];
    expect(usesSameNodes(query, [{ kind: "direct", url: "http://cb1:8095", label: "" }])).toBe(
      true,
    );
    expect(usesSameNodes(query, [{ kind: "direct", url: "http://cb9:8095", label: "" }])).toBe(
      false,
    );
    const origin = "https://cb.example.com:443";
    expect(
      usesSameNodes(
        [{ kind: "direct", url: origin, path: "/_p/query", label: "" }],
        [{ kind: "direct", url: origin, path: "/_p/cbas", label: "" }],
      ),
    ).toBe(true);
  });

  test("buildConfig sends derived Analytics routes", () => {
    const config = buildConfig(form({ analyticsEnabled: true }));
    expect(config.analytics?.routes).toEqual([
      { kind: "direct", url: "http://cb1.internal:8095", label: "" },
    ]);
    expect(buildConfig(form()).analytics).toBeNull();
  });
});

describe("validateForm", () => {
  test("passes a complete form", () => {
    expect(validateForm(form(), "save")).toEqual({});
  });

  test("uses the server's field keys", () => {
    const errors = validateForm(
      form({
        name: " ",
        username: "",
        password: "",
        scope: "inventory",
        queryRoutes: [direct(""), { ...emptyRoute("tunnel"), path: "/bad path" }],
        timeoutSeconds: "0",
        parallelism: "65",
      }),
      "save",
    );
    expect(Object.keys(errors).sort()).toEqual(
      [
        "name",
        "password",
        "query.routes.0.url",
        "query.routes.1.path",
        "query.routes.1.targetId",
        "routing.maxParallelism",
        "scope",
        "timeoutSeconds",
        "username",
      ].sort(),
    );
  });

  test("testing does not need a name, editing does not need a password", () => {
    expect(validateForm(form({ name: "" }), "test")).toEqual({});
    expect(validateForm(form({ editing: true, password: "" }), "save")).toEqual({});
  });

  test("flags same-node Analytics over tunnel routes", () => {
    const errors = validateForm(
      form({
        analyticsEnabled: true,
        queryRoutes: [{ ...emptyRoute("tunnel"), targetId: "t1" }],
      }),
      "save",
    );
    expect(errors["analytics.routes"]).toBeDefined();
  });
});
