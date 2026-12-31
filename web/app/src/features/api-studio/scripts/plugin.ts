import { randomUUID } from "@/lib/utils";
import type { ApiReferencePlugin } from "@scalar/types/api-reference";
import type { OperationScripts, PreRequestFailure } from "../api";
import { operationKey } from "../documents";
import { OPERATION_HEADER, type RelayedResponse, RUN_HEADER } from "../proxy-fetch";
import { runScript } from "./run";
import {
  LIMITS,
  type ScriptInput,
  type ScriptOutput,
  type ScriptPhase,
  type ScriptRequestInfo,
} from "./types";

/** The parts of Scalar's experimental `RequestFactory` the plugin touches. */
interface RequestBuilder {
  method: string;
  baseUrl?: string;
  path: { raw: string };
  headers: Headers;
  query: URLSearchParams;
  body: { mode: string; value: unknown } | null;
}

interface VariablesStore {
  getVariables: () => Record<string, string>;
  getEnvironment: () => { key: string; value: string }[];
  setEnvironment?: (entries: { key: string; value: string }[]) => void;
}

export interface ScriptRun {
  id: string;
  at: number;
  operation: string;
  phase: ScriptPhase;
  output: ScriptOutput;
}

export interface ScriptHost {
  scriptsFor: (method: string, path: string) => OperationScripts | undefined;
  record: (run: ScriptRun) => void;
  /** Variable changes a script made, for the session's environment overrides. */
  variablesChanged: (changes: Record<string, string | null>) => void;
  takeRelayed: (runId: string) => RelayedResponse | undefined;
  /** `stop` cancels the send when a pre-request script fails; `send` sends it anyway. */
  preRequestFailure: () => PreRequestFailure;
}

/** Requests that never produce a response (network errors, aborts) must not accumulate. */
const MAX_PENDING = 32;

function label(method: string, path: string): string {
  return `${method.toUpperCase()} ${path}`;
}

function requestInfo(builder: RequestBuilder): ScriptRequestInfo {
  const query = builder.query.toString();
  const url = `${(builder.baseUrl ?? "").replace(/\/+$/, "")}${builder.path.raw}${query ? `?${query}` : ""}`;
  const headers: [string, string][] = [];
  builder.headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (lower !== RUN_HEADER && lower !== OPERATION_HEADER) headers.push([name, value]);
  });
  const body =
    builder.body?.mode === "raw" && typeof builder.body.value === "string"
      ? builder.body.value
      : null;
  return { method: builder.method, url, headers, body };
}

function applyVariables(
  store: VariablesStore | undefined,
  changes: Record<string, string | null>,
): void {
  if (!store?.setEnvironment || Object.keys(changes).length === 0) return;
  const entries = new Map(store.getEnvironment().map((entry) => [entry.key, entry.value]));
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) entries.delete(key);
    else entries.set(key, value);
  }
  store.setEnvironment([...entries].map(([key, value]) => ({ key, value })));
}

async function readBody(
  response: Response,
): Promise<{ body: string; truncated: boolean; size: number }> {
  const bytes = new Uint8Array(await response.arrayBuffer());
  const truncated = bytes.byteLength > LIMITS.responseBodyBytes;
  const visible = truncated ? bytes.subarray(0, LIMITS.responseBodyBytes) : bytes;
  return { body: new TextDecoder().decode(visible), truncated, size: bytes.byteLength };
}

export function createScriptsPlugin(host: ScriptHost): ApiReferencePlugin {
  const pendingRequests = new Map<string, ScriptRequestInfo>();

  const run = async (
    phase: ScriptPhase,
    operation: string,
    input: Omit<ScriptInput, "phase" | "requestName">,
  ) => {
    const output = await runScript({ ...input, phase, requestName: operation });
    host.record({ id: randomUUID(), at: Date.now(), operation, phase, output });
    return output;
  };

  const clientPlugin = {
    hooks: {
      beforeRequest: async (payload: {
        requestBuilder: RequestBuilder;
        variablesStore?: VariablesStore;
      }) => {
        const builder = payload.requestBuilder;
        builder.headers.set(OPERATION_HEADER, operationKey(builder.method, builder.path.raw));
        const scripts = host.scriptsFor(builder.method, builder.path.raw);
        if (!scripts?.preRequest.trim() && !scripts?.postResponse.trim()) return;
        const runId = randomUUID();
        builder.headers.set(RUN_HEADER, runId);
        const operation = label(builder.method, builder.path.raw);

        if (scripts.preRequest.trim()) {
          const output = await run("pre-request", operation, {
            code: scripts.preRequest,
            variables: payload.variablesStore?.getVariables() ?? {},
            request: requestInfo(builder),
            response: null,
          });
          applyVariables(payload.variablesStore, output.variables);
          host.variablesChanged(output.variables);
          if (output.error && host.preRequestFailure() === "stop") {
            builder.headers.delete(RUN_HEADER);
            throw new Error(`Pre-request script failed: ${output.error}`);
          }
          for (const [name, value] of Object.entries(output.headers)) {
            if (name === RUN_HEADER || name === OPERATION_HEADER) continue;
            if (value === null) builder.headers.delete(name);
            else builder.headers.set(name, value);
          }
          for (const [name, value] of Object.entries(output.query)) {
            if (value === null) builder.query.delete(name);
            else builder.query.set(name, value);
          }
        }
        pendingRequests.set(runId, requestInfo(builder));
        if (pendingRequests.size > MAX_PENDING) {
          const oldest = pendingRequests.keys().next().value;
          if (oldest) pendingRequests.delete(oldest);
        }
      },

      responseReceived: async (payload: {
        response: Response;
        request: Request;
        requestBuilder: RequestBuilder;
        variablesStore?: VariablesStore;
        responseDuration?: number;
      }) => {
        const runId = payload.request.headers.get(RUN_HEADER);
        if (!runId) return;
        const request = pendingRequests.get(runId);
        pendingRequests.delete(runId);
        const relayed = host.takeRelayed(runId);
        const builder = payload.requestBuilder;
        const scripts = host.scriptsFor(builder.method, builder.path.raw);
        if (!request || !scripts?.postResponse.trim()) return;

        const { body, truncated, size } = await readBody(payload.response);
        const headers: [string, string][] = relayed
          ? relayed.headers.map(({ name, value }) => [name, value])
          : [...payload.response.headers];
        const output = await run("post-response", label(builder.method, builder.path.raw), {
          code: scripts.postResponse,
          variables: payload.variablesStore?.getVariables() ?? {},
          request: { ...request, url: relayed?.response.url || payload.request.url },
          response: {
            status: payload.response.status,
            statusText: payload.response.statusText,
            headers,
            body,
            bodyTruncated: truncated,
            responseTimeMs: Math.round(relayed?.durationMs ?? payload.responseDuration ?? 0),
            sizeBytes: relayed?.sizeBytes ?? size,
          },
        });
        applyVariables(payload.variablesStore, output.variables);
        host.variablesChanged(output.variables);
      },
    },
  };

  return () => ({
    name: "tester-scripts",
    extensions: [],
    apiClientPlugins: [clientPlugin],
  });
}
