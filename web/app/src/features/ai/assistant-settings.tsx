import { KeyRound, Loader2, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { aiApi, type Overview, type ProviderId, type ProviderInfo } from "./api";

const HINTS: Record<ProviderId, string> = {
  openai:
    "Platform API key from platform.openai.com. The lowest-cost model (e.g. GPT-4o Mini) is picked automatically by default.",
  anthropic:
    "API key from console.anthropic.com. The lowest-cost model (e.g. Claude 3.5 Haiku) is picked automatically by default.",
  cursor:
    "Cursor API key from Dashboard → Integrations. Runs with lowest-cost model (e.g. cursor-small) and Tester's tools only.",
  openai_compatible:
    "Any OpenAI-compatible endpoint (Ollama, vLLM, LM Studio, gateways). Lowest-cost / lightweight model prioritized.",
};

function ProviderCard({
  info,
  active,
  onChange,
}: {
  info: ProviderInfo;
  active: boolean;
  onChange: (next: Overview) => void;
}) {
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(info.baseUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(!info.configured);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onChange(await aiApi.saveKey(info.id, apiKey, baseUrl.trim() || null));
      setApiKey("");
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the key.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      onChange(await aiApi.removeKey(info.id));
      setEditing(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the key.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      className={cn(
        "rounded-xl border border-line shadow-2xs bg-canvas",
        active && "border-primary/60",
      )}
    >
      <CardHeader className="gap-6 p-14">
        <div className="flex items-center gap-6">
          <CardTitle className="text-sm font-semibold text-primary">{info.label}</CardTitle>
          {info.configured && <Badge variant="good">{info.maskedKey}</Badge>}
          {active && <Badge variant="secondary">active</Badge>}
          {info.configured && (
            <div className="ml-auto flex gap-4">
              <Button size="xs" variant="ghost" onClick={() => setEditing((v) => !v)}>
                {editing ? "Cancel" : "Replace key"}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove ${info.label} key`}
                disabled={busy}
                onClick={() => void remove()}
              >
                <Trash2 />
              </Button>
            </div>
          )}
        </div>
        <CardDescription className="text-xs text-secondary leading-relaxed">
          {HINTS[info.id]}
        </CardDescription>
      </CardHeader>
      {editing && (
        <CardContent className="p-14 pt-0">
          <form className="space-y-10" onSubmit={(e) => void save(e)}>
            {info.id === "openai_compatible" && (
              <div className="space-y-4">
                <Label htmlFor={`${info.id}-url`} className="text-xs font-medium">
                  Base URL
                </Label>
                <Input
                  id={`${info.id}-url`}
                  className="h-34"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="http://127.0.0.1:11434/v1"
                  required
                />
              </div>
            )}
            <div className="space-y-4">
              <Label htmlFor={`${info.id}-key`} className="text-xs font-medium">
                API key
              </Label>
              <div className="flex gap-6">
                <Input
                  id={`${info.id}-key`}
                  className="h-34"
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  required
                />
                <Button type="submit" size="sm" disabled={busy || apiKey.trim().length < 8}>
                  {busy ? <Loader2 className="animate-spin" /> : <KeyRound />}
                  Verify &amp; save
                </Button>
              </div>
            </div>
            {busy && !error && (
              <p className="text-caption text-secondary">
                Checking the key with {info.label}…
                {info.id === "cursor" &&
                  " The first check starts Cursor's agent runtime and can take 10–20 seconds."}
              </p>
            )}
            {error && <p className="text-caption text-line-error">{error}</p>}
          </form>
        </CardContent>
      )}
    </Card>
  );
}

export function AssistantSettings({
  overview,
  onChange,
}: {
  overview: Overview;
  onChange: (next: Overview) => void;
}) {
  return (
    <div className="space-y-10">
      <Alert className="p-10">
        <AlertDescription>
          Keys are verified with the provider, then stored AES-256-GCM encrypted on this Tester
          server, bound to your account; only a masked preview is ever shown. Conversations are
          private to you. The assistant acts with your permissions, and anything that changes data
          waits for your approval.
        </AlertDescription>
      </Alert>
      {overview.providers.map((info) => (
        <ProviderCard
          key={info.id}
          info={info}
          active={overview.active === info.id}
          onChange={onChange}
        />
      ))}
    </div>
  );
}
