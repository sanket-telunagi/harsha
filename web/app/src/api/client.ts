import { getSyncClientId } from "./sync-client";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export class NetworkError extends Error {
  constructor(message = "Could not reach the server.") {
    super(message);
    this.name = "NetworkError";
  }
}

const jsonHeaders = {
  "content-type": "application/json",
  "x-tester-client": "web",
} as const;

async function parseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return {};
  }
}

function envelopeError(data: unknown): ApiError | null {
  if (typeof data !== "object" || data === null || !("error" in data)) return null;
  const err = (data as { error: unknown }).error;
  if (typeof err !== "object" || err === null) return null;
  const code = "code" in err && typeof err.code === "string" ? err.code : "server.error";
  const message =
    "message" in err && typeof err.message === "string" ? err.message : "Request failed.";
  const fields =
    "fields" in err && typeof err.fields === "object" && err.fields !== null
      ? (err.fields as Record<string, string>)
      : {};
  return new ApiError(500, code, message, fields);
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      cache: "no-store",
      credentials: "same-origin",
      headers: {
        ...jsonHeaders,
        "x-tester-sync-client": getSyncClientId(),
        ...init.headers,
      },
    });
  } catch (err: unknown) {
    if (init.signal?.aborted) {
      throw new Error("Request aborted");
    }
    throw new NetworkError();
  }

  const data = await parseJson(response);
  if (!response.ok) {
    const apiErr = envelopeError(data);
    if (apiErr) {
      throw new ApiError(response.status, apiErr.code, apiErr.message, apiErr.fields);
    }
    throw new ApiError(response.status, "server.error", "Request failed.");
  }
  return data as T;
}

export function get<T>(path: string): Promise<T> {
  return request<T>(path, { method: "GET" });
}

export function post<T>(
  path: string,
  body?: unknown,
  init?: Omit<RequestInit, "method" | "body">,
): Promise<T> {
  return request<T>(path, {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    ...init,
  });
}

export function put<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "PUT", body: JSON.stringify(body) });
}

export function patch<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}

export function del<T>(path: string): Promise<T> {
  return request<T>(path, { method: "DELETE" });
}
