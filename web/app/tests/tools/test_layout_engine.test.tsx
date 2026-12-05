import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  buildDependencyGraph,
  type DependencyGraph,
  detectCycles,
  extractDependencies,
  getExecutionOrder,
  hasCycle,
  resolveBinding,
  resolveWidgetInputs,
  type StateSnapshot,
  ToolStateProvider,
  ToolStateStore,
  useBatchUpdate,
  useEmitOutput,
  useNodeState,
  useSetToolValue,
  useToolSnapshot,
  useToolState,
  useToolValue,
  useWidgetBinding,
} from "../../src/features/tools/engine";

// ===========================================================================
// Unit Tests: ToolStateStore
// ===========================================================================

describe("ToolStateStore - Scoped Reactive State Management", () => {
  test("initializes with variables, runtime values, and node states", () => {
    const store = new ToolStateStore({
      initialVars: { apiBaseUrl: "https://api.test", timeout: 5000 },
      initialValues: { selectedId: "row-1", activeUser: "alice" },
      initialNodeState: { node_1: { page: 1, pageSize: 20 } },
    });

    const snapshot = store.getSnapshot();
    expect(snapshot.$vars["apiBaseUrl"]).toBe("https://api.test");
    expect(snapshot.$vars["timeout"]).toBe(5000);
    expect(snapshot.$state["selectedId"]).toBe("row-1");
    expect(snapshot.$state["activeUser"]).toBe("alice");
    expect(snapshot.$nodeState["node_1"]?.["page"]).toBe(1);
    expect(snapshot.version).toBe(0);
  });

  test("backward-compatible constructor accepting raw initialVars object", () => {
    const store = new ToolStateStore({ defaultLimit: 50, theme: "dark" });
    expect(store.getValue("$vars.defaultLimit")).toBe(50);
    expect(store.getValue("$vars.theme")).toBe("dark");
  });

  test("setValue immutably updates $state, $vars, and nested paths", () => {
    const store = new ToolStateStore({
      initialValues: { user: { profile: { name: "Bob", role: "admin" } } },
    });

    const snap0 = store.getSnapshot();
    expect(store.getValue("$state.user.profile.name")).toBe("Bob");

    store.setValue("$state.user.profile.name", "Charlie");
    const snap1 = store.getSnapshot();

    expect(store.getValue("$state.user.profile.name")).toBe("Charlie");
    expect(store.getValue("$state.user.profile.role")).toBe("admin");
    expect(snap1.version).toBe(1);
    expect(snap1).not.toBe(snap0);
    expect(snap1.$state).not.toBe(snap0.$state);
  });

  test("setValue with default path prefix defaults to $state", () => {
    const store = new ToolStateStore();
    store.setValue("filterText", "search-term");
    expect(store.getValue("$state.filterText")).toBe("search-term");
    expect(store.getValue("filterText")).toBe("search-term");
  });

  test("suppression guard prevents redundant updates and subscriber notifications", () => {
    const store = new ToolStateStore({ initialValues: { counter: 10 } });
    let notifyCount = 0;
    store.subscribe(() => {
      notifyCount++;
    });

    // Setting identical primitive value
    store.setValue("$state.counter", 10);
    expect(notifyCount).toBe(0);
    expect(store.getSnapshot().version).toBe(0);

    // Setting new value
    store.setValue("$state.counter", 11);
    expect(notifyCount).toBe(1);
    expect(store.getSnapshot().version).toBe(1);

    // Setting identical object value (shallow check)
    store.setValue("$state.user", { id: "u1" });
    expect(notifyCount).toBe(2);
    store.setValue("$state.user", { id: "u1" });
    expect(notifyCount).toBe(2); // suppressed
  });

  test("batchUpdate applies multiple state mutations with a single listener notification", () => {
    const store = new ToolStateStore({
      initialVars: { baseUrl: "http://localhost" },
      initialValues: { count: 1 },
    });

    let notifyCount = 0;
    store.subscribe(() => {
      notifyCount++;
    });

    store.batchUpdate({
      "$state.count": 2,
      "$state.selectedRow": { id: 101, name: "Item 101" },
      "$vars.baseUrl": "https://production.api",
    });

    expect(notifyCount).toBe(1);
    expect(store.getValue("$state.count")).toBe(2);
    expect(store.getValue("$state.selectedRow.name")).toBe("Item 101");
    expect(store.getValue("$vars.baseUrl")).toBe("https://production.api");
  });

  test("batchUpdate with no actual changes suppresses notification", () => {
    const store = new ToolStateStore({ initialValues: { status: "ready" } });
    let notified = false;
    store.subscribe(() => {
      notified = true;
    });

    store.batchUpdate({ "$state.status": "ready" });
    expect(notified).toBe(false);
  });

  test("isolated per-widget node state management", () => {
    const store = new ToolStateStore();
    store.setNodeState("widget_table_1", { sortColumn: "created_at", sortAsc: true });

    expect(store.getNodeState("widget_table_1")).toEqual({
      sortColumn: "created_at",
      sortAsc: true,
    });
    expect(store.getValue("$nodeState.widget_table_1.sortColumn")).toBe("created_at");

    // Independent node
    store.setNodeState("widget_chart_2", { zoomLevel: 2 });
    expect(store.getNodeState("widget_chart_2")).toEqual({ zoomLevel: 2 });
    expect(store.getNodeState("widget_table_1")?.["sortColumn"]).toBe("created_at");
  });

  test("emitOutput correctly routes widget events to target state paths", () => {
    const store = new ToolStateStore();
    const outputBindings = {
      onSelectRow: "$state.selectedItem",
      onExecute: "$state.executionLog",
    };

    store.emitOutput(outputBindings, "onSelectRow", { id: "res-99", title: "Target" });
    expect(store.getValue("$state.selectedItem")).toEqual({ id: "res-99", title: "Target" });

    // Event not in bindings is safely ignored
    store.emitOutput(outputBindings, "onUnknownEvent", "ignored");
    expect(store.getValue("$state.onUnknownEvent")).toBeUndefined();
  });

  test("subscription lifecycle and unsubscribe", () => {
    const store = new ToolStateStore();
    let count = 0;
    const unsubscribe = store.subscribe(() => {
      count++;
    });

    store.setValue("a", 1);
    store.setValue("b", 2);
    expect(count).toBe(2);

    unsubscribe();
    store.setValue("c", 3);
    expect(count).toBe(2); // no further calls after unsubscribe
  });
});

// ===========================================================================
// Unit Tests: BindingResolver & DAG Engine
// ===========================================================================

describe("BindingResolver - Expression Evaluation & Dependency Analysis", () => {
  const snapshot: StateSnapshot = {
    $state: {
      userId: "usr_42",
      selectedRow: { id: "row-7", host: "10.0.0.1", port: 8080 },
      flag: true,
      count: 15,
    },
    $vars: {
      apiDomain: "api.internal.net",
      defaultPort: 443,
    },
    $nodeState: {
      table_node: { currentPage: 3 },
    },
    version: 1,
  };

  test("resolves scoped prefixes ($state, $vars, $nodeState)", () => {
    expect(resolveBinding("$state.userId", snapshot)).toBe("usr_42");
    expect(resolveBinding("$state.selectedRow.host", snapshot)).toBe("10.0.0.1");
    expect(resolveBinding("$vars.apiDomain", snapshot)).toBe("api.internal.net");
    expect(resolveBinding("$vars.defaultPort", snapshot)).toBe(443);
    expect(resolveBinding("$nodeState.table_node.currentPage", snapshot)).toBe(3);
  });

  test("resolves colon-prefixed shorthand (:key)", () => {
    expect(resolveBinding(":userId", snapshot)).toBe("usr_42");
    expect(resolveBinding(":selectedRow.port", snapshot)).toBe(8080);
    expect(resolveBinding(":apiDomain", snapshot)).toBe("api.internal.net");
  });

  test("resolves exact single mustache syntax preserving exact data types", () => {
    expect(resolveBinding("{{$state.selectedRow}}", snapshot)).toEqual({
      id: "row-7",
      host: "10.0.0.1",
      port: 8080,
    });
    expect(resolveBinding("{{$state.flag}}", snapshot)).toBe(true);
    expect(resolveBinding("{{$state.count}}", snapshot)).toBe(15);
    expect(resolveBinding("{{apiDomain}}", snapshot)).toBe("api.internal.net");
  });

  test("interpolates template strings with embedded mustache tags", () => {
    const expr = "http://{{$vars.apiDomain}}:{{$state.selectedRow.port}}/users/{{$state.userId}}";
    expect(resolveBinding(expr, snapshot)).toBe("http://api.internal.net:8080/users/usr_42");
  });

  test("safe fallback on non-existent properties returns undefined without throwing", () => {
    expect(resolveBinding("$state.missingProperty", snapshot)).toBeUndefined();
    expect(resolveBinding("$vars.undefinedKey", snapshot)).toBeUndefined();
    expect(resolveBinding("$nodeState.non_existent.key", snapshot)).toBeUndefined();
    expect(resolveBinding(undefined, snapshot)).toBeUndefined();
    expect(resolveBinding("", snapshot)).toBeUndefined();
  });

  test("static string literals passed through verbatim", () => {
    expect(resolveBinding("SELECT * FROM table", snapshot)).toBe("SELECT * FROM table");
    expect(resolveBinding("https://example.com/health", snapshot)).toBe(
      "https://example.com/health",
    );
  });

  test("extractDependencies extracts all referenced state paths", () => {
    expect(extractDependencies("$state.selectedId")).toEqual(["$state.selectedId"]);
    expect(extractDependencies("$vars.apiUrl")).toEqual(["$vars.apiUrl"]);
    expect(extractDependencies(":selectedRow.id")).toEqual(["$state.selectedRow.id"]);

    const multiExpr = "https://{{$vars.apiDomain}}:{{$state.port}}/items/{{itemId}}";
    const deps = extractDependencies(multiExpr);
    expect(deps).toContain("$vars.apiDomain");
    expect(deps).toContain("$state.port");
    expect(deps).toContain("$state.itemId");
  });

  test("builds dependency graph and detects topological execution order", () => {
    // Widget A produces $state.selectedRow
    // Widget B consumes $state.selectedRow and produces $state.queryResult
    // Widget C consumes $state.queryResult
    const ast = [
      {
        id: "widget_a",
        type: "widget",
        outputBindings: { onSelect: "$state.selectedRow" },
      },
      {
        id: "widget_b",
        type: "widget",
        inputBindings: { row: "$state.selectedRow" },
        outputBindings: { onDone: "$state.queryResult" },
      },
      {
        id: "widget_c",
        type: "widget",
        inputBindings: { data: "$state.queryResult" },
      },
    ];

    const graph = buildDependencyGraph(ast);
    expect(graph.nodeDependencies.get("widget_b")?.has("widget_a")).toBe(true);
    expect(graph.nodeDependencies.get("widget_c")?.has("widget_b")).toBe(true);
    expect(hasCycle(graph)).toBe(false);

    const order = getExecutionOrder(graph);
    expect(order.indexOf("widget_a")).toBeLessThan(order.indexOf("widget_b"));
    expect(order.indexOf("widget_b")).toBeLessThan(order.indexOf("widget_c"));
  });

  test("detects cyclic dependencies safely without hanging or throwing", () => {
    // Node X outputs $state.v1 consumed by Node Y
    // Node Y outputs $state.v2 consumed by Node X (Cycle!)
    const cyclicAst = [
      {
        id: "node_x",
        type: "widget",
        inputBindings: { in: "$state.v2" },
        outputBindings: { out: "$state.v1" },
      },
      {
        id: "node_y",
        type: "widget",
        inputBindings: { in: "$state.v1" },
        outputBindings: { out: "$state.v2" },
      },
    ];

    const graph = buildDependencyGraph(cyclicAst);
    expect(hasCycle(graph)).toBe(true);
    const cycles = detectCycles(graph);
    expect(cycles.length).toBeGreaterThan(0);

    // Topological sort gracefully recovers and includes all nodes
    const order = getExecutionOrder(graph);
    expect(order).toContain("node_x");
    expect(order).toContain("node_y");
  });

  test("resolveWidgetInputs combines static config with dynamic bindings", () => {
    const config = { title: "Default Title", limit: 10, mode: "fast" };
    const inputBindings = {
      limit: "$state.count",
      endpoint: "$vars.apiDomain",
    };

    const resolved = resolveWidgetInputs(config, inputBindings, snapshot);
    expect(resolved["title"]).toBe("Default Title");
    expect(resolved["mode"]).toBe("fast");
    expect(resolved["limit"]).toBe(15); // overridden by binding
    expect(resolved["endpoint"]).toBe("api.internal.net"); // added by binding
  });
});

// ===========================================================================
// Component Tests: React Context Provider & Hooks
// ===========================================================================

describe("ToolStateProvider & React Hooks Integration", () => {
  function TestConsumerWidget({ nodeId }: { nodeId: string }) {
    const store = useToolState();
    const currentQuery = useToolValue<string>("$state.query");
    const boundInputs = useWidgetBinding(nodeId, { target: "$state.targetHost" }, { port: 80 });
    const emit = useEmitOutput({ onDone: "$state.executionStatus" });
    const [nodeData, setNodeData] = useNodeState(nodeId);

    return (
      <div data-testid={`test-widget-${nodeId}`}>
        <span className="query-val">{currentQuery || "no-query"}</span>
        <span className="bound-target">{String(boundInputs["target"] || "no-target")}</span>
        <span className="bound-port">{String(boundInputs["port"])}</span>
        <span className="node-status">{String(nodeData?.["step"] || "none")}</span>
        <button
          type="button"
          onClick={() => {
            emit("onDone", "finished-ok");
            setNodeData({ step: "complete" });
          }}
        >
          Action
        </button>
      </div>
    );
  }

  test("ToolStateProvider renders child components with provided store", () => {
    const store = new ToolStateStore({
      initialValues: {
        query: "SELECT id FROM accounts",
        targetHost: "cluster.internal",
      },
      initialNodeState: {
        test_node: { step: "init" },
      },
    });

    const html = renderToString(
      <ToolStateProvider store={store}>
        <TestConsumerWidget nodeId="test_node" />
      </ToolStateProvider>,
    );

    expect(html).toContain('data-testid="test-widget-test_node"');
    expect(html).toContain("SELECT id FROM accounts");
    expect(html).toContain("cluster.internal");
    expect(html).toContain("80");
    expect(html).toContain("init");
  });

  test("ToolStateProvider renders with initialVars and initialValues props", () => {
    const html = renderToString(
      <ToolStateProvider
        initialVars={{ env: "production" }}
        initialValues={{ query: "SELECT 100", targetHost: "db.prod" }}
      >
        <TestConsumerWidget nodeId="node_auto" />
      </ToolStateProvider>,
    );

    expect(html).toContain("SELECT 100");
    expect(html).toContain("db.prod");
  });

  test("useToolState throws descriptive error when used outside provider", () => {
    expect(() => {
      renderToString(<TestConsumerWidget nodeId="orphan_node" />);
    }).toThrow("useToolState must be used within a ToolStateProvider");
  });

  test("dynamic reactive data propagation across widgets via store updates", () => {
    const store = new ToolStateStore({
      initialValues: { query: "QUERY_V1", targetHost: "host_v1" },
    });

    // Initial render
    let html = renderToString(
      <ToolStateProvider store={store}>
        <TestConsumerWidget nodeId="node_w" />
      </ToolStateProvider>,
    );
    expect(html).toContain("QUERY_V1");
    expect(html).toContain("host_v1");

    // Dynamic state update
    store.setValue("$state.query", "QUERY_V2");
    store.setValue("$state.targetHost", "host_v2");

    // Subsequent render reflects updated reactive values
    html = renderToString(
      <ToolStateProvider store={store}>
        <TestConsumerWidget nodeId="node_w" />
      </ToolStateProvider>,
    );
    expect(html).toContain("QUERY_V2");
    expect(html).toContain("host_v2");
  });
});
