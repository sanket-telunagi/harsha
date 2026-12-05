let clientId: string | null = null;

export function getSyncClientId(): string {
  if (!clientId) {
    clientId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  }
  return clientId;
}
