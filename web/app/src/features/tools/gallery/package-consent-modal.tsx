import { Bot, KeyRound, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchScriptScopes, type ScriptScope, type ToolManifest } from "../api";

/** What a tool package will be allowed to do, derived from its manifest. */
export interface PackageCapabilities {
  id: string;
  version: string;
  name: string;
  description?: string;
  scopes: string[];
  actions: string[];
  mcpActions: string[];
  secrets: string[];
}

export function capabilitiesFromManifest(manifest: ToolManifest): PackageCapabilities {
  const script = manifest.backendScript;
  const code = script?.code ?? "";
  const actions = Array.from(code.matchAll(/^(?:async\s+)?def\s+([A-Za-z]\w*)\s*\(/gm))
    .map((m) => m[1] ?? "")
    .filter((name) => !name.startsWith("_"));
  return {
    id: manifest.id,
    version: manifest.version,
    name: manifest.name,
    description: manifest.description,
    scopes: script?.scopes ?? [],
    actions,
    mcpActions: (script?.actions ?? []).filter((a) => a.mcp).map((a) => a.name),
    secrets: Object.entries(manifest.variables ?? {})
      .filter(([, def]) => def?.type === "secret")
      .map(([key]) => key),
  };
}

export interface PackageConsentModalProps {
  capabilities: PackageCapabilities | null;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Shown before a package is installed or imported: scopes, MCP exposure, and secrets. */
export function PackageConsentModal({
  capabilities,
  busy = false,
  onConfirm,
  onCancel,
}: PackageConsentModalProps) {
  const [scopeInfo, setScopeInfo] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!capabilities) return;
    fetchScriptScopes()
      .then((scopes: ScriptScope[]) =>
        setScopeInfo(Object.fromEntries(scopes.map((s) => [s.name, s.description]))),
      )
      .catch(() => setScopeInfo({}));
  }, [capabilities]);

  if (!capabilities) return null;
  const scopes = Array.from(new Set(["auth.me", ...capabilities.scopes]));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-16">
      <div
        role="dialog"
        aria-modal="true"
        data-testid="package-consent-modal"
        className="w-full max-w-520 rounded-xl border border-border bg-card shadow-lg flex flex-col"
      >
        <div className="flex items-center justify-between px-18 py-14 border-b border-border">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Install {capabilities.name}</h2>
            <span className="text-[11px] font-mono text-muted-foreground">
              {capabilities.id}@{capabilities.version}
            </span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-4 rounded hover:bg-muted text-muted-foreground"
            aria-label="Cancel"
          >
            <X className="size-14" />
          </button>
        </div>

        <div className="p-18 flex flex-col gap-14 text-xs">
          {capabilities.description && (
            <p className="text-muted-foreground">{capabilities.description}</p>
          )}

          <section className="flex flex-col gap-6">
            <span className="flex items-center gap-6 font-semibold text-foreground">
              <ShieldCheck className="size-13 text-primary" /> When you run it, this tool may
            </span>
            <ul className="flex flex-col gap-4" data-testid="consent-scopes">
              {scopes.map((scope) => (
                <li key={scope} className="flex gap-8">
                  <span className="font-mono text-[11px] text-foreground shrink-0 w-128">
                    {scope}
                  </span>
                  <span className="text-muted-foreground">{scopeInfo[scope] ?? ""}</span>
                </li>
              ))}
            </ul>
            <span className="text-[11px] text-muted-foreground">
              It always acts as the person running it and only reaches data that person can already
              access.
            </span>
          </section>

          {capabilities.mcpActions.length > 0 && (
            <section className="flex flex-col gap-4">
              <span className="flex items-center gap-6 font-semibold text-foreground">
                <Bot className="size-13 text-primary" /> Exposed to AI agents (MCP)
              </span>
              <span className="font-mono text-[11px]" data-testid="consent-mcp">
                {capabilities.mcpActions.join(", ")}
              </span>
              <span className="text-[11px] text-muted-foreground">
                Agents with an access token that has the tools.execute scope can call these actions
                as you.
              </span>
            </section>
          )}

          {capabilities.secrets.length > 0 && (
            <section className="flex flex-col gap-4">
              <span className="flex items-center gap-6 font-semibold text-foreground">
                <KeyRound className="size-13 text-primary" /> Secrets to fill in after install
              </span>
              <span className="font-mono text-[11px]">{capabilities.secrets.join(", ")}</span>
            </section>
          )}

          {capabilities.actions.length > 0 && (
            <span className="text-[11px] text-muted-foreground">
              Actions: <span className="font-mono">{capabilities.actions.join(", ")}</span>
            </span>
          )}
        </div>

        <div className="flex justify-end gap-8 px-18 py-12 border-t border-border">
          <button
            type="button"
            onClick={onCancel}
            className="h-32 px-14 rounded-md border border-border text-xs font-semibold hover:bg-muted"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            data-testid="consent-confirm-btn"
            className="h-32 px-14 rounded-md bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-60"
          >
            {busy ? "Installing..." : "Install"}
          </button>
        </div>
      </div>
    </div>
  );
}
