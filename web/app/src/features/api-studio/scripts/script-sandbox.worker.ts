/// <reference lib="webworker" />
// Served with its own Content-Security-Policy (no network, no nested workers); the
// server and the Vite dev server match this file by its "script-sandbox.worker" name.
import { type Compiler, defaultCompiler, executeScript } from "./runtime";
import type {
  ScriptInput,
  ScriptOutput,
  ScriptResponseInfo,
  ScriptSendRequestInput,
} from "./types";

type WorkerInboundMessage =
  | ScriptInput
  | { kind: "sendRequestResult"; id: number; response?: ScriptResponseInfo; error?: string };

const BLOCKED_GLOBALS = [
  "fetch",
  "fetchLater",
  "XMLHttpRequest",
  "WebSocket",
  "WebSocketStream",
  "WebTransport",
  "EventSource",
  "importScripts",
  "Worker",
  "SharedWorker",
  "BroadcastChannel",
  "MessageChannel",
  "caches",
  "indexedDB",
  "openDatabase",
  "Request",
  "Response",
  "eval",
  "Function",
  "postMessage",
  "close",
  "onmessage",
  "location",
  "FileSystemSyncAccessHandle",
  "FileSystemFileHandle",
  "StorageManager",
  "cookieStore",
  "Notification",
  "SharedArrayBuffer",
] as const;

const scope = globalThis as unknown as Record<string, unknown>;
const send = (globalThis as unknown as DedicatedWorkerGlobalScope).postMessage.bind(globalThis);
const compile: Compiler = defaultCompiler;
const nativeSetTimeout = setTimeout;
const nativeSetInterval = setInterval;

function neutralise(target: object, name: string): void {
  try {
    Object.defineProperty(target, name, { value: undefined, writable: false, configurable: false });
  } catch {
    try {
      (target as Record<string, unknown>)[name] = undefined;
    } catch {
      // Checked below: anything still reachable aborts the run.
    }
  }
}

/** Remove network, storage, messaging and code-construction capabilities. Returns what survived. */
function lockdown(): string[] {
  // Capture function prototypes and standard constructors BEFORE scope neutralization
  const functionPrototypes = [
    Function.prototype,
    Object.getPrototypeOf(() => {}),
    Object.getPrototypeOf(async () => {}),
    Object.getPrototypeOf(function* () {}),
    Object.getPrototypeOf(async function* () {}),
  ] as object[];

  const standardConstructors = [
    Object,
    Function,
    Array,
    String,
    Number,
    Boolean,
    Symbol,
    BigInt,
    Promise,
    Map,
    Set,
    WeakMap,
    WeakSet,
    RegExp,
    Date,
    Error,
  ] as object[];

  for (const name of BLOCKED_GLOBALS) {
    for (let target: object | null = scope; target; target = Object.getPrototypeOf(target)) {
      if (Object.hasOwn(target, name)) neutralise(target, name);
    }
  }

  // Neutralize navigator network and storage APIs in Web Workers
  if (typeof navigator !== "undefined") {
    neutralise(navigator, "sendBeacon");
    neutralise(navigator, "locks");
    neutralise(navigator, "storage");
    neutralise(navigator, "serviceWorker");
  }

  // Prevent blocking / freezing worker threads via Atomics
  if (typeof Atomics !== "undefined") {
    neutralise(Atomics, "wait");
    neutralise(Atomics, "waitAsync");
  }

  // Neutralize constructor on function prototypes so scripts cannot reach Function / AsyncFunction
  for (const prototype of functionPrototypes) neutralise(prototype, "constructor");

  // Neutralize constructor on standard constructors to block constructor-chain traversal
  for (const ctor of standardConstructors) neutralise(ctor, "constructor");

  const timer = (native: typeof setTimeout) =>
    ((handler: unknown, timeout?: number, ...args: unknown[]) => {
      if (typeof handler !== "function")
        throw new TypeError("Timers need a function, not a string.");
      return native(handler as () => void, timeout, ...args);
    }) as typeof setTimeout;
  scope.setTimeout = timer(nativeSetTimeout);
  scope.setInterval = timer(nativeSetInterval as typeof setTimeout);

  const survivors: string[] = BLOCKED_GLOBALS.filter((name) => scope[name] !== undefined);
  if (
    functionPrototypes.some(
      (prototype) => (prototype as { constructor?: unknown }).constructor !== undefined,
    )
  ) {
    survivors.push("Function constructor");
  }
  return survivors;
}

function failure(error: string): ScriptOutput {
  return {
    ok: false,
    error,
    logs: [],
    tests: [],
    variables: {},
    headers: {},
    query: {},
    durationMs: 0,
  };
}

let started = false;
let nextRequestId = 1;
const pendingRequests = new Map<
  number,
  { resolve: (res: ScriptResponseInfo) => void; reject: (err: Error) => void }
>();

function bridgeSendRequest(req: ScriptSendRequestInput): Promise<ScriptResponseInfo> {
  return new Promise((resolve, reject) => {
    const id = nextRequestId++;
    pendingRequests.set(id, { resolve, reject });
    send({ kind: "sendRequest", id, request: req });
  });
}

self.addEventListener("message", (event: MessageEvent<WorkerInboundMessage>) => {
  const payload = event.data;
  if (
    payload &&
    typeof payload === "object" &&
    "kind" in payload &&
    payload.kind === "sendRequestResult"
  ) {
    const pending = pendingRequests.get(payload.id);
    if (!pending) return;
    pendingRequests.delete(payload.id);
    if (payload.error) {
      pending.reject(new Error(payload.error));
    } else if (payload.response) {
      pending.resolve(payload.response);
    } else {
      pending.reject(new Error("Empty response from sendRequest bridge."));
    }
    return;
  }

  if (started) return;
  started = true;
  const input = payload as ScriptInput;
  const survivors = lockdown();
  if (survivors.length > 0) {
    send(failure(`The script sandbox could not disable: ${survivors.join(", ")}.`));
    return;
  }
  void executeScript(input, compile, () => performance.now(), bridgeSendRequest).then(
    (output) => send(output),
    (error: unknown) => send(failure(error instanceof Error ? error.message : String(error))),
  );
});
