import { ApiError, del, get, patch, post, put } from "@/api/client";

export type ProviderId = "openai" | "anthropic" | "cursor" | "openai_compatible";

export type ProviderInfo = {
  id: ProviderId;
  label: string;
  configured: boolean;
  model: string | null;
  baseUrl: string | null;
  maskedKey: string | null;
};

export type Overview = { active: ProviderId | null; providers: ProviderInfo[] };

export type ModelOption = { id: string; label: string };

export type ModelList = {
  provider: ProviderId;
  models: ModelOption[];
  auto: string | null;
  selected: string;
};

export type ConversationSummary = {
  id: string;
  title: string;
  provider: ProviderId | null;
  model: string | null;
  updatedAt: number;
};

export type UiBlock = {
  type: "table" | "stats" | "keyValue" | "list" | "callout" | "code" | "bar" | "actions";
  title?: string;
  columns?: string[];
  rows?: unknown[][];
  items?: Record<string, string | number | boolean>[];
  tone?: "info" | "success" | "warning" | "error";
  text?: string;
  language?: string;
  code?: string;
};

export type UiSpec = { title?: string; blocks: UiBlock[] };

export type ToolStatus = "awaiting_approval" | "running" | "completed" | "error" | "rejected";

export type ToolPart = {
  type: "tool";
  id: string;
  name: string;
  title?: string;
  args?: Record<string, unknown>;
  status: ToolStatus;
  result?: unknown;
  error?: string;
  approvalId?: string;
  destructive?: boolean;
  writes?: boolean;
};

export type OpenUIPart = {
  type: "openui";
  id: string;
  mode: "present" | "prompt";
  ui: string;
};

export type Part =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | ToolPart
  | { type: "ui"; id: string; spec: UiSpec }
  | OpenUIPart
  | { type: "action"; id: string; action: "navigate"; path: string }
  | { type: "error"; message: string };

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  parts: Part[] | null;
};

export type Conversation = {
  id: string;
  title: string;
  provider: ProviderId | null;
  model: string | null;
  messages: ChatMessage[];
};

export type StreamEvent =
  | {
      type: "start";
      conversationId: string;
      userMessageId: string;
      provider: ProviderId;
      model: string;
    }
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  | ({ type: "tool" } & Omit<ToolPart, "type">)
  | { type: "ui"; id: string; spec: UiSpec }
  | { type: "openui"; id: string; mode: "present" | "prompt"; ui: string }
  | { type: "action"; id: string; action: "navigate"; path: string }
  | { type: "error"; message: string; code?: string }
  | { type: "done" };

export const aiApi = {
  overview: () => get<Overview>("/api/ai/providers"),
  saveKey: (provider: ProviderId, apiKey: string, baseUrl: string | null) =>
    put<Overview>(`/api/ai/providers/${provider}`, { apiKey, baseUrl }),
  removeKey: (provider: ProviderId) => del<Overview>(`/api/ai/providers/${provider}`),
  models: (provider: ProviderId) => get<ModelList>(`/api/ai/providers/${provider}/models`),
  setPreference: (provider: ProviderId, model: string) =>
    put<Overview>("/api/ai/preference", { provider, model }),
  conversations: () =>
    get<{ conversations: ConversationSummary[] }>("/api/ai/conversations").then(
      (r) => r.conversations,
    ),
  conversation: (id: string) => get<Conversation>(`/api/ai/conversations/${id}`),
  rename: (id: string, title: string) =>
    patch<{ ok: boolean }>(`/api/ai/conversations/${id}`, { title }),
  remove: (id: string) => del<{ ok: boolean }>(`/api/ai/conversations/${id}`),
  answer: (approvalId: string, approve: boolean, remember = false) =>
    post<{ ok: boolean }>(`/api/ai/approvals/${encodeURIComponent(approvalId)}`, {
      approve,
      remember,
    }),
};

export type ChatRequest = {
  prompt: string;
  conversationId: string | null;
  provider: ProviderId | null;
  model: string | null;
  route: string;
  pageTitle: string;
  selection: string | null;
};

export async function streamChat(
  body: ChatRequest,
  signal: AbortSignal,
  onEvent: (event: StreamEvent) => void,
): Promise<void> {
  const response = await fetch("/api/ai/chat", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json", "x-tester-client": "web" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok || !response.body) {
    let message = "The assistant could not start a reply.";
    try {
      const data = (await response.json()) as { error?: { message?: string; code?: string } };
      if (data.error?.message) message = data.error.message;
      throw new ApiError(response.status, data.error?.code ?? "ai.error", message);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(response.status, "ai.error", message);
    }
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      const line = frame.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      try {
        onEvent(JSON.parse(line.slice(5).trim()) as StreamEvent);
      } catch {
        // Ignore a malformed frame rather than dropping the whole reply.
      }
    }
  }
}

/** Fold one stream event into an assistant message's parts (mirrors the server recorder). */
export function applyEvent(parts: Part[], event: StreamEvent): Part[] {
  switch (event.type) {
    case "text":
    case "reasoning": {
      const last = parts[parts.length - 1];
      if (last && last.type === event.type) {
        return [...parts.slice(0, -1), { ...last, text: last.text + event.delta }];
      }
      return [...parts, { type: event.type, text: event.delta }];
    }
    case "tool": {
      const { type: _type, ...body } = event;
      const index = parts.findIndex((p) => p.type === "tool" && p.id === body.id);
      if (index === -1) return [...parts, { type: "tool", ...body }];
      const next = [...parts];
      next[index] = { ...(next[index] as ToolPart), ...body };
      return next;
    }
    case "ui":
    case "openui":
    case "action":
      return [...parts, event];
    case "error":
      return [...parts, { type: "error", message: event.message }];
    default:
      return parts;
  }
}
