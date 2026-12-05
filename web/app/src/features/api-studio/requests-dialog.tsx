import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { tunnelsApi, type UserTarget } from "@/features/tunnels";
import type { PreRequestFailure, TunnelRoute, WorkspaceSettings } from "./api";
import {
  ErrorText,
  fieldClass,
  primaryButton,
  quietButton,
  StudioDialog,
  secondaryButton,
} from "./dialog";

const MAX_ROUTES = 50;

/** `scheme://host[:port]` for an http(s) URL or origin, or null when it isn't one. */
export function canonicalOrigin(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function validateRoutes(routes: TunnelRoute[]): string | null {
  if (routes.length > MAX_ROUTES) return `Use at most ${MAX_ROUTES} routes.`;
  const seen = new Set<string>();
  for (const route of routes) {
    const origin = canonicalOrigin(route.origin);
    if (!origin) return `${route.origin || "An empty origin"} is not an http or https origin.`;
    if (!route.targetId) return `Choose a tunnel target for ${origin}.`;
    if (seen.has(origin)) return `${origin} is routed twice.`;
    seen.add(origin);
  }
  return null;
}

export interface RequestsDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  routes: TunnelRoute[];
  settings: WorkspaceSettings;
  canEdit: boolean;
  /** Server origins from the workspace's documents, offered as route origins. */
  suggestedOrigins: string[];
  onSave: (routes: TunnelRoute[], settings: WorkspaceSettings) => void;
}

export function RequestsDialog({
  isOpen,
  onOpenChange,
  routes,
  settings,
  canEdit,
  suggestedOrigins,
  onSave,
}: RequestsDialogProps) {
  const [draft, setDraft] = useState<TunnelRoute[]>(routes);
  const [draftSettings, setDraftSettings] = useState(settings);
  const [targets, setTargets] = useState<UserTarget[] | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setDraft(routes);
    setDraftSettings(settings);
    setError(null);
    setTargetError(null);
    let active = true;
    tunnelsApi
      .userTargets()
      .then((response) => {
        if (active)
          setTargets(
            response.targets.filter((t) => t.protocol === "http" || t.protocol === "https"),
          );
      })
      .catch((caught: unknown) => {
        if (active)
          setTargetError(
            caught instanceof Error ? caught.message : "Could not load tunnel targets.",
          );
      });
    return () => {
      active = false;
    };
  }, [isOpen, routes, settings]);

  const update = (index: number, change: Partial<TunnelRoute>) =>
    setDraft((current) =>
      current.map((route, at) => (at === index ? { ...route, ...change } : route)),
    );

  const unrouted = suggestedOrigins.filter(
    (origin) => !draft.some((route) => canonicalOrigin(route.origin) === origin),
  );

  const save = (close: () => void) => {
    const normalized = draft.map((route) => ({
      origin: canonicalOrigin(route.origin) ?? route.origin.trim(),
      targetId: route.targetId,
    }));
    const problem = validateRoutes(normalized);
    if (problem) {
      setError(problem);
      return;
    }
    onSave(normalized, draftSettings);
    close();
  };

  const setting = <K extends keyof WorkspaceSettings>(key: K, value: WorkspaceSettings[K]) =>
    setDraftSettings((current) => ({ ...current, [key]: value }));

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="Requests"
      description="How this workspace sends requests. Changes apply to everyone who uses it."
      widthClass="max-w-640"
    >
      {(close) => (
        <div className="flex flex-col gap-20">
          <section>
            <h3 className="text-label-strong text-primary">Tunnel routes</h3>
            <p className="mt-4 text-caption text-secondary">
              Requests to an origin are sent through a tunnel target instead of directly. The target
              must point at the same host and port, and you need access to it.
            </p>
            {targetError && <ErrorText>{targetError}</ErrorText>}
            <ul className="mt-8 flex flex-col gap-6">
              {draft.length === 0 && (
                <li className="text-caption text-secondary">Every request goes out directly.</li>
              )}
              {draft.map((route, index) => {
                const known = targets?.find((target) => target.id === route.targetId);
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity until saved.
                  <li key={index} className="flex items-center gap-6">
                    <input
                      aria-label="Origin"
                      value={route.origin}
                      disabled={!canEdit}
                      placeholder="https://api.internal:8443"
                      onChange={(event) => update(index, { origin: event.target.value })}
                      className={`${fieldClass} min-w-0 flex-1 font-mono`}
                    />
                    <select
                      aria-label="Tunnel target"
                      value={route.targetId}
                      disabled={!canEdit}
                      onChange={(event) => update(index, { targetId: event.target.value })}
                      className={`${fieldClass} w-220`}
                    >
                      <option value="">Choose a target…</option>
                      {route.targetId && !known && (
                        <option value={route.targetId}>Unavailable target</option>
                      )}
                      {targets?.map((target) => (
                        <option key={target.id} value={target.id}>
                          {`${target.name} (${target.tunnelName})${target.effectiveAccess ? "" : " — no access"}`}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      aria-label="Remove route"
                      disabled={!canEdit}
                      onClick={() => setDraft((current) => current.filter((_, at) => at !== index))}
                      className={quietButton}
                    >
                      <Trash2 aria-hidden="true" className="size-14" />
                    </button>
                  </li>
                );
              })}
            </ul>
            {canEdit && (
              <div className="mt-8 flex flex-wrap items-center gap-6">
                <button
                  type="button"
                  disabled={draft.length >= MAX_ROUTES}
                  onClick={() => setDraft((current) => [...current, { origin: "", targetId: "" }])}
                  className={quietButton}
                >
                  <Plus aria-hidden="true" className="size-14" />
                  Add route
                </button>
                {unrouted.slice(0, 5).map((origin) => (
                  <button
                    key={origin}
                    type="button"
                    disabled={draft.length >= MAX_ROUTES}
                    onClick={() => setDraft((current) => [...current, { origin, targetId: "" }])}
                    className={`${quietButton} font-mono`}
                  >
                    <Plus aria-hidden="true" className="size-12" />
                    {origin}
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="flex flex-col gap-10">
            <h3 className="text-label-strong text-primary">Behavior</h3>
            <label className="flex flex-col gap-4 text-caption text-secondary">
              When a pre-request script fails
              <select
                value={draftSettings.preRequestFailure}
                disabled={!canEdit}
                onChange={(event) =>
                  setting("preRequestFailure", event.target.value as PreRequestFailure)
                }
                className={`${fieldClass} max-w-320`}
              >
                <option value="stop">Don't send the request</option>
                <option value="send">Send it anyway</option>
              </select>
            </label>
            <label className="flex items-start gap-8 text-caption text-primary">
              <input
                type="checkbox"
                checked={draftSettings.saveHistory}
                disabled={!canEdit}
                onChange={(event) => setting("saveHistory", event.target.checked)}
                className="mt-2"
              />
              <span>
                Save requests to history
                <span className="block text-secondary">
                  Each person's history is private. Secrets in headers and URLs are redacted.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-8 text-caption text-primary">
              <input
                type="checkbox"
                checked={draftSettings.persistScriptVariables}
                disabled={!canEdit}
                onChange={(event) => setting("persistScriptVariables", event.target.checked)}
                className="mt-2"
              />
              <span>
                Save variables that scripts set into the selected environment
                <span className="block text-secondary">
                  Otherwise they last until you reload the workspace. Secret variables stay private
                  to you.
                </span>
              </span>
            </label>
          </section>

          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex justify-end gap-8">
            <button type="button" onClick={close} className={secondaryButton}>
              {canEdit ? "Cancel" : "Close"}
            </button>
            {canEdit && (
              <button type="button" onClick={() => save(close)} className={primaryButton}>
                Save
              </button>
            )}
          </div>
        </div>
      )}
    </StudioDialog>
  );
}
