import { useEffect, useRef } from "react";
import { getSyncClientId } from "./sync-client";

const CHANGE_EVENT = "tester:server-change";

export interface ServerChange {
  resources: string[];
}

function dispatchChange(resources: string[]) {
  window.dispatchEvent(new CustomEvent<ServerChange>(CHANGE_EVENT, { detail: { resources } }));
}

export function notifyServerChange(resources: string[]): void {
  if (typeof window !== "undefined") dispatchChange(resources);
}

export function useServerSyncEvents(): void {
  useEffect(() => {
    let source: EventSource | null = null;
    let reconnecting = false;

    const connect = () => {
      if (document.visibilityState === "hidden" || source) return;
      const query = new URLSearchParams({ client: getSyncClientId() });
      source = new EventSource(`/api/sync/events?${query}`);
      source.addEventListener("change", (event) => {
        try {
          const change = JSON.parse((event as MessageEvent<string>).data) as ServerChange;
          if (
            Array.isArray(change.resources) &&
            change.resources.every((item) => typeof item === "string")
          ) {
            dispatchChange(change.resources);
          }
        } catch (error) {
          console.error("Could not read server sync event", error);
        }
      });
      source.onopen = () => {
        if (reconnecting) {
          reconnecting = false;
          dispatchChange(["*"]);
        }
      };
      source.onerror = () => {
        reconnecting = true;
      };
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        source?.close();
        source = null;
      } else {
        connect();
        dispatchChange(["*"]);
      }
    };

    connect();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      source?.close();
    };
  }, []);
}

export function useServerChanges(resources: string[], onChange: () => void): void {
  const callbackRef = useRef(onChange);
  const resourceKey = resources.join("\0");

  useEffect(() => {
    callbackRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const expected = new Set(resourceKey.split("\0"));
    const handleChange = (event: Event) => {
      const changed = (event as CustomEvent<ServerChange>).detail?.resources;
      if (changed?.some((resource) => resource === "*" || expected.has(resource))) {
        callbackRef.current();
      }
    };
    window.addEventListener(CHANGE_EVENT, handleChange);
    return () => window.removeEventListener(CHANGE_EVENT, handleChange);
  }, [resourceKey]);
}
