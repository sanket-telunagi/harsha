import type { RequestData, HttpMethod } from "./api";

const CHANNEL_NAME = "tester:api-client-sync:v1";

export type ApiClientSyncEvent =
  | {
      type: "request-saved";
      senderId: string;
      requestId: string;
      collectionId: string;
      name: string;
      method: HttpMethod;
      url: string;
      folder: string | null;
      sortOrder: number;
      updatedAt: number;
      data: RequestData;
    }
  | {
      type: "request-deleted";
      senderId: string;
      requestId: string;
      collectionId: string;
    }
  | {
      type: "collection-updated";
      senderId: string;
      collectionId: string;
      revision?: number;
    }
  | {
      type: "environment-updated";
      senderId: string;
      environmentId?: string;
    }
  | {
      type: "history-updated";
      senderId: string;
    };

let tabSenderId: string | null = null;

export function getApiClientTabId(): string {
  if (!tabSenderId) {
    tabSenderId =
      globalThis.crypto?.randomUUID?.() ??
      `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
  return tabSenderId;
}

type SyncPayload = ApiClientSyncEvent extends infer E
  ? E extends { senderId: string }
    ? Omit<E, "senderId">
    : never
  : never;

let sharedChannel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!sharedChannel) {
    sharedChannel = new BroadcastChannel(CHANNEL_NAME);
  }
  return sharedChannel;
}

/** Broadcasts an API Client mutation instantly to sibling browser tabs on the same origin. */
export function publishApiClientSync(event: SyncPayload): void {
  const ch = getChannel();
  if (!ch) return;
  try {
    ch.postMessage({ ...event, senderId: getApiClientTabId() } satisfies ApiClientSyncEvent);
  } catch {
    // ignore closed/unsupported channel errors
  }
}

/** Subscribes to API Client sync events emitted by other browser tabs (ignoring self). */
export function subscribeApiClientSync(
  handler: (event: ApiClientSyncEvent) => void,
): () => void {
  const ch = getChannel();
  if (!ch) return () => {};
  const selfId = getApiClientTabId();
  const listener = (msg: MessageEvent<ApiClientSyncEvent>) => {
    const data = msg.data;
    if (!data || typeof data !== "object" || data.senderId === selfId) return;
    handler(data);
  };
  ch.addEventListener("message", listener);
  return () => {
    ch.removeEventListener("message", listener);
  };
}
