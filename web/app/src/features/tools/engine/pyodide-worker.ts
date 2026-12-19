/**
 * Sandboxed In-Browser Python Execution Worker using Pyodide (WebAssembly).
 *
 * Executes local calculations, JSON transforms, and state manipulation in a dedicated
 * Web Worker with zero server latency and zero local system access.
 */

export interface PyodideRunResult {
  success: boolean;
  result?: any;
  error?: string | null;
  logs: string[];
  executionTimeMs: number;
}

// In-line worker script loaded as a Blob URL to avoid bundler packaging issues
const WORKER_SCRIPT = `
let pyodideInstance = null;

async function initPyodide() {
  if (pyodideInstance) return pyodideInstance;
  try {
    importScripts("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js");
    pyodideInstance = await loadPyodide({
      stdout: (text) => postMessage({ type: "log", level: "info", text }),
      stderr: (text) => postMessage({ type: "log", level: "error", text }),
    });
    // Remove network & dynamic script primitives after Pyodide init so sandboxed Python
    // cannot invoke same-origin authenticated APIs via js.fetch / XHR / WebSocket.
    for (const key of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts"]) {
      try {
        Object.defineProperty(self, key, { value: undefined, configurable: false, writable: false });
      } catch {
        self[key] = undefined;
      }
    }
    if (self.navigator && "sendBeacon" in self.navigator) {
      try {
        Object.defineProperty(self.navigator, "sendBeacon", { value: undefined, configurable: false, writable: false });
      } catch {
        // ignore non-configurable navigator property
      }
    }
    return pyodideInstance;
  } catch (err) {
    throw new Error("Failed to load Pyodide WebAssembly runtime: " + (err.message || err));
  }
}

self.onmessage = async (e) => {
  const { id, code, variables } = e.data;
  const startTime = performance.now();
  const logs = [];

  const logHandler = (msg) => {
    if (msg.type === "log") {
      logs.push(msg.text);
    }
  };

  try {
    const py = await initPyodide();
    
    // Inject variables
    py.globals.set("variables", py.toPy(variables || {}));

    // Redirect stdout/stderr inside Python
    py.runPython(\`
import sys, io
sys_stdout_buf = io.StringIO()
sys_stderr_buf = io.StringIO()
sys.stdout = sys_stdout_buf
sys.stderr = sys_stderr_buf
\`);

    const evalResult = py.runPython(code);
    
    // Extract output streams
    const capturedStdout = py.runPython("sys_stdout_buf.getvalue()");
    const capturedStderr = py.runPython("sys_stderr_buf.getvalue()");
    if (capturedStdout) logs.push(...capturedStdout.trim().split("\\n").filter(Boolean));
    if (capturedStderr) logs.push(...capturedStderr.trim().split("\\n").filter(Boolean).map(l => "[stderr] " + l));

    let jsResult = undefined;
    if (evalResult !== undefined && evalResult !== null) {
      jsResult = typeof evalResult.toJs === "function" ? evalResult.toJs() : evalResult;
    }

    const elapsed = Math.round(performance.now() - startTime);
    postMessage({ id, success: true, result: jsResult, logs, executionTimeMs: elapsed });
  } catch (err) {
    const elapsed = Math.round(performance.now() - startTime);
    postMessage({
      id,
      success: false,
      error: err.message || String(err),
      logs,
      executionTimeMs: elapsed,
    });
  }
};
`;

let workerInstance: Worker | null = null;
let messageCounter = 0;

function getWorker(): Worker | null {
  if (typeof window === "undefined" || typeof Worker === "undefined") {
    return null;
  }
  if (!workerInstance) {
    try {
      const blob = new Blob([WORKER_SCRIPT], { type: "application/javascript" });
      const workerUrl = URL.createObjectURL(blob);
      workerInstance = new Worker(workerUrl);
    } catch (err) {
      console.warn("Failed to create Pyodide worker, falling back:", err);
      return null;
    }
  }
  return workerInstance;
}

export async function runClientPython(
  code: string,
  variables: Record<string, any> = {},
  timeoutMs = 15000,
): Promise<PyodideRunResult> {
  const worker = getWorker();
  if (!worker) {
    return {
      success: false,
      error: "Web Worker environment is not supported in this runtime.",
      logs: [],
      executionTimeMs: 0,
    };
  }

  const id = ++messageCounter;

  return new Promise<PyodideRunResult>((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve({
        success: false,
        error: `Client Python execution timed out after ${timeoutMs / 1000}s`,
        logs: [],
        executionTimeMs: timeoutMs,
      });
    }, timeoutMs);

    const onMessage = (e: MessageEvent) => {
      if (e.data && e.data.id === id) {
        cleanup();
        resolve({
          success: e.data.success,
          result: e.data.result,
          error: e.data.error,
          logs: e.data.logs || [],
          executionTimeMs: e.data.executionTimeMs || 0,
        });
      }
    };

    const onError = (e: ErrorEvent) => {
      cleanup();
      resolve({
        success: false,
        error: e.message || "Unknown worker error",
        logs: [],
        executionTimeMs: 0,
      });
    };

    function cleanup() {
      clearTimeout(timer);
      worker?.removeEventListener("message", onMessage);
      worker?.removeEventListener("error", onError);
    }

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);

    worker.postMessage({ id, code, variables });
  });
}
