import { useNavigate } from "@tanstack/react-router";
import { Bot, Check, Copy, KeyRound, Loader2, Plug, Sparkles, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { fetchMcpExports, type McpExport } from "@/features/tools/api";
import {
  type AccessTokenListItem,
  type AccessTokenScope,
  accessTokenApi,
  MCP_PROTOCOL,
  TOKEN_PRESETS,
} from "./access-tokens";
import { aiApi, type Overview } from "./api";
import { AssistantSettings } from "./assistant-settings";

function copyText(text: string, label: string) {
  void navigator.clipboard.writeText(text).then(
    () => toast.success("Copied", label),
    () => toast.error("Copy failed", "Could not copy to the clipboard."),
  );
}

function formatTs(ms: number): string {
  return new Date(ms).toLocaleString();
}

function McpConnectionCard() {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const endpoint = `${origin}/mcp`;

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        harsha: {
          type: "http",
          url: endpoint,
          headers: {
            Authorization: "Bearer YOUR_TOKEN",
          },
        },
      },
    },
    null,
    2,
  );

  const example = `curl -sS -X POST '${endpoint}' \\
  -H 'Authorization: Bearer YOUR_TOKEN' \\
  -H 'Content-Type: application/json' \\
  -H 'Accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"${MCP_PROTOCOL}","capabilities":{},"clientInfo":{"name":"my-client","version":"1.0.0"}}}'`;

  return (
    <Card>
      <CardHeader className="gap-4">
        <div className="flex items-center gap-8">
          <Plug className="size-16 text-primary" />
          <CardTitle className="text-base">MCP server</CardTitle>
        </div>
        <CardDescription>
          External agents (Cursor, Claude Desktop, custom clients) connect over Streamable HTTP with
          a personal access token. The in-app assistant uses your session and does not need a token.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-12">
        <dl className="grid gap-8 sm:grid-cols-2">
          <div className="space-y-2">
            <dt className="text-xs font-medium uppercase tracking-wide text-secondary">
              HTTP endpoint
            </dt>
            <dd className="flex items-center gap-6">
              <code className="min-w-0 flex-1 truncate rounded-md bg-subtle px-8 py-4 font-mono text-xs">
                {endpoint}
              </code>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Copy endpoint"
                onClick={() => copyText(endpoint, "MCP URL")}
              >
                <Copy className="size-12" />
              </Button>
            </dd>
          </div>
          <div className="space-y-2">
            <dt className="text-xs font-medium uppercase tracking-wide text-secondary">Protocol</dt>
            <dd className="flex flex-wrap gap-4">
              <Badge variant="secondary">MCP {MCP_PROTOCOL}</Badge>
              <Badge variant="outline">Streamable HTTP</Badge>
            </dd>
          </div>
        </dl>
        <Alert variant="info">
          <AlertTitle className="text-caption">Authentication</AlertTitle>
          <AlertDescription className="text-caption">
            Send <code className="font-mono text-xs">Authorization: Bearer &lt;token&gt;</code> on
            every request. Remote clients are supported when authenticated with a scoped access
            token (set <code className="font-mono text-xs">mcp_allow_remote = false</code> in{" "}
            <code className="font-mono text-xs">tester.toml</code> to restrict to loopback).
          </AlertDescription>
        </Alert>
        <div>
          <p className="mb-4 text-xs font-medium text-secondary">
            Cursor <code className="font-mono">mcp.json</code> configuration
          </p>
          <pre className="max-h-[220px] overflow-auto rounded-md border border-line bg-subtle/50 p-10 font-mono text-[11px] leading-relaxed">
            {cursorConfig}
          </pre>
          <Button
            size="xs"
            variant="outline"
            className="mt-6"
            onClick={() => copyText(cursorConfig, "Cursor mcp.json")}
          >
            <Copy className="size-12" /> Copy mcp.json
          </Button>
        </div>
        <div>
          <p className="mb-4 text-xs font-medium text-secondary">Initialize example</p>
          <pre className="max-h-[200px] overflow-auto rounded-md border border-line bg-subtle/50 p-10 font-mono text-[11px] leading-relaxed">
            {example}
          </pre>
          <Button
            size="xs"
            variant="outline"
            className="mt-6"
            onClick={() => copyText(example, "cURL example")}
          >
            <Copy className="size-12" /> Copy example
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function AccessTokensPanel() {
  const [scopes, setScopes] = useState<AccessTokenScope[]>([]);
  const [tokens, setTokens] = useState<AccessTokenListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [expiresDays, setExpiresDays] = useState(90);
  const [picked, setPicked] = useState<Set<string>>(new Set(["auth.me", "mcp.discover"]));
  const [busy, setBusy] = useState(false);
  const [secretDialog, setSecretDialog] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [s, t] = await Promise.all([accessTokenApi.scopes(), accessTokenApi.list()]);
      setScopes(s);
      setTokens(t);
    } catch (err) {
      toast.error("Could not load tokens", err instanceof Error ? err.message : "Request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const scopeNames = useMemo(() => new Set(scopes.map((s) => s.name)), [scopes]);

  function applyPreset(presetId: string) {
    const preset = TOKEN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setPicked(new Set(preset.scopes.filter((s) => scopeNames.has(s))));
  }

  function toggleScope(scope: string, on: boolean) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(scope);
      else next.delete(scope);
      if (!next.has("auth.me")) next.add("auth.me");
      return next;
    });
  }

  async function create() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const res = await accessTokenApi.create(name.trim(), [...picked], expiresDays);
      setSecretDialog(res.secret);
      setDialogOpen(false);
      setName("");
      await reload();
      toast.success("Token created", "Copy the secret now — it will not be shown again.");
    } catch (err) {
      toast.error("Could not create token", err instanceof Error ? err.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    try {
      await accessTokenApi.revoke(id);
      await reload();
      toast.success("Token revoked");
    } catch (err) {
      toast.error("Revoke failed", err instanceof Error ? err.message : "Request failed.");
    }
  }

  return (
    <div className="space-y-16">
      <div className="flex flex-wrap items-center justify-between gap-8">
        <p className="text-sm text-secondary">
          Personal access tokens for MCP and automation. Each token is tied to your user and team
          context.
        </p>
        <Button size="sm" onClick={() => setDialogOpen(true)}>
          <KeyRound className="size-14" /> Create token
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-0">
          <CardTitle className="text-sm">Quick presets</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-6 pt-8">
          {TOKEN_PRESETS.map((p) => (
            <Button key={p.id} size="xs" variant="outline" onClick={() => applyPreset(p.id)}>
              {p.label}
            </Button>
          ))}
        </CardContent>
      </Card>

      {loading ? (
        <p className="flex items-center gap-6 text-sm text-secondary">
          <Loader2 className="size-14 animate-spin" /> Loading tokens…
        </p>
      ) : tokens.length === 0 ? (
        <Alert>
          <AlertDescription>
            No access tokens yet. Create one to connect an external MCP client.
          </AlertDescription>
        </Alert>
      ) : (
        <div className="rounded-lg border border-line">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Prefix</TableHead>
                <TableHead>Scopes</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead className="w-[80px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {tokens.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-medium">{t.name}</TableCell>
                  <TableCell className="font-mono text-xs">{t.tokenPrefix}…</TableCell>
                  <TableCell>
                    <div className="flex max-w-[280px] flex-wrap gap-4">
                      {t.scopes.slice(0, 4).map((s) => (
                        <Badge key={s} variant="outline" className="text-[10px]">
                          {s}
                        </Badge>
                      ))}
                      {t.scopes.length > 4 && (
                        <Badge variant="secondary" className="text-[10px]">
                          +{t.scopes.length - 4}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-secondary">{formatTs(t.expiresAt)}</TableCell>
                  <TableCell>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Revoke token"
                      onClick={() => void revoke(t.id)}
                    >
                      <Trash2 className="size-12 text-line-error" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Available scopes</CardTitle>
          <CardDescription>What each scope allows when attached to a token.</CardDescription>
        </CardHeader>
        <CardContent>
          <ScrollArea className="max-h-[320px] pr-8">
            <ul className="space-y-8">
              {scopes.map((s) => (
                <li key={s.name} className="rounded-md border border-line/60 px-10 py-8">
                  <p className="font-mono text-xs font-semibold text-primary">{s.name}</p>
                  <p className="mt-2 text-xs text-secondary leading-relaxed">{s.description}</p>
                </li>
              ))}
            </ul>
          </ScrollArea>
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Create access token</DialogTitle>
            <DialogDescription>
              Choose scopes carefully. The secret is shown only once.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-12 py-4">
            <div className="space-y-4">
              <Label htmlFor="token-name">Name</Label>
              <Input
                id="token-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="My MCP client"
              />
            </div>
            <div className="space-y-4">
              <Label htmlFor="token-expiry">Expires in (days)</Label>
              <Input
                id="token-expiry"
                type="number"
                min={1}
                max={365}
                value={expiresDays}
                onChange={(e) => setExpiresDays(Number(e.target.value) || 90)}
              />
            </div>
            <div className="space-y-6">
              <Label>Scopes</Label>
              <div className="max-h-[220px] space-y-6 overflow-y-auto rounded-md border border-line p-8">
                {scopes.map((s) => (
                  <label
                    key={s.name}
                    htmlFor={`scope-${s.name}`}
                    className="flex cursor-pointer items-start gap-8 text-xs"
                  >
                    <Checkbox
                      id={`scope-${s.name}`}
                      checked={picked.has(s.name)}
                      disabled={s.name === "auth.me"}
                      onCheckedChange={(v) => toggleScope(s.name, Boolean(v))}
                    />
                    <span>
                      <span className="font-mono font-medium">{s.name}</span>
                      <span className="mt-2 block text-secondary">{s.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy || !name.trim()} onClick={() => void create()}>
              {busy ? <Loader2 className="animate-spin" /> : <Check />} Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={secretDialog !== null} onOpenChange={(o) => !o && setSecretDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Your new token</DialogTitle>
            <DialogDescription>
              Copy this secret now. It cannot be retrieved later.
            </DialogDescription>
          </DialogHeader>
          <pre className="break-all rounded-md bg-subtle p-10 font-mono text-xs">
            {secretDialog}
          </pre>
          <DialogFooter>
            <Button onClick={() => secretDialog && copyText(secretDialog, "Token secret")}>
              <Copy className="size-12" /> Copy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CustomToolMcpExports() {
  const [exports, setExports] = useState<McpExport[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchMcpExports()
      .then(setExports)
      .catch(() => setExports([]))
      .finally(() => setLoading(false));
  }, []);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-8">
          <Bot className="size-16" />
          <CardTitle className="text-base">Custom tool actions on MCP</CardTitle>
        </div>
        <CardDescription>
          Actions your tools expose with MCP enabled. Callers need{" "}
          <code className="font-mono text-xs">tools.execute</code> on their token.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <p className="text-sm text-secondary">Loading exports…</p>
        ) : exports.length === 0 ? (
          <p className="text-sm text-secondary">
            No MCP-exported custom tool actions for your account.
          </p>
        ) : (
          <ScrollArea className="max-h-[360px]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tool</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>MCP name</TableHead>
                  <TableHead>Hints</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {exports.map((row) => (
                  <TableRow key={row.name}>
                    <TableCell className="text-xs">{row.toolName}</TableCell>
                    <TableCell className="font-mono text-xs">{row.action}</TableCell>
                    <TableCell className="font-mono text-xs">{row.name}</TableCell>
                    <TableCell>
                      <div className="flex gap-4">
                        {row.readOnly && <Badge variant="good">read</Badge>}
                        {row.destructive && <Badge variant="bad">destructive</Badge>}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        )}
      </CardContent>
    </Card>
  );
}

function InAppAssistantPanel({
  overview,
  onOverview,
}: {
  overview: Overview | null;
  onOverview: (o: Overview) => void;
}) {
  const navigate = useNavigate();

  return (
    <div className="space-y-16">
      <Card className="border-primary/20 bg-gradient-to-br from-subtle/80 to-canvas">
        <CardHeader>
          <div className="flex flex-wrap items-center gap-8">
            <Sparkles className="size-18 text-primary" />
            <div>
              <CardTitle className="text-base">In-app assistant</CardTitle>
              <CardDescription>
                Global agent across Tester. Open with{" "}
                <kbd className="rounded border border-line bg-canvas px-4 py-1 font-mono text-[10px]">
                  Ctrl+J
                </kbd>{" "}
                from any page. Drag the panel edge to resize on desktop.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-8">
          <Button size="sm" onClick={() => navigate({ to: "/", search: {} })}>
            Open workspace
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              localStorage.setItem("tester_ai_dock_open", "true");
              window.dispatchEvent(
                new CustomEvent("tester:toggle-assistant", { detail: { open: true } }),
              );
            }}
          >
            Open assistant panel
          </Button>
        </CardContent>
      </Card>

      {overview ? (
        <AssistantSettings overview={overview} onChange={onOverview} />
      ) : (
        <p className="text-sm text-secondary">Loading provider keys…</p>
      )}

      <Separator />

      <div className="space-y-8">
        <h3 className="text-sm font-semibold text-primary">Built-in platform tools</h3>
        <p className="text-xs text-secondary leading-relaxed">
          The assistant can call Tester&apos;s MCP catalog (databases, API Client, API Studio,
          tunnels, load testing, schedules, mail, and more). Destructive or write operations pause
          for your approval in chat. SQL writes use <code className="font-mono">allowWrites</code>{" "}
          and an extra confirmation.
        </p>
        <ul className="grid gap-6 sm:grid-cols-2 text-xs text-secondary">
          {[
            "Query & manage workbooks",
            "HTTP requests via API Client",
            "Tunnel probes & routes",
            "Custom tool actions (tools.execute)",
          ].map((item) => (
            <li
              key={item}
              className="flex items-center gap-6 rounded-md border border-line px-8 py-6"
            >
              <Check className="size-12 shrink-0 text-emerald-600" />
              {item}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function AiMcpSettingsSection() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [tab, setTab] = useState("assistant");

  useEffect(() => {
    aiApi
      .overview()
      .then(setOverview)
      .catch(() => setOverview(null));
  }, []);

  return (
    <div className="space-y-20">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">AI &amp; MCP</h2>
        <p className="mt-2 text-sm text-muted-foreground leading-normal">
          Configure the in-app assistant, connect external MCP clients, and manage personal access
          tokens.
        </p>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList variant="line" className="w-full justify-start gap-8 border-b border-line pb-0">
          <TabsTrigger value="assistant" className="gap-6">
            <Sparkles className="size-14" /> Assistant
          </TabsTrigger>
          <TabsTrigger value="mcp" className="gap-6">
            <Plug className="size-14" /> MCP server
          </TabsTrigger>
          <TabsTrigger value="tokens" className="gap-6">
            <KeyRound className="size-14" /> Access tokens
          </TabsTrigger>
          <TabsTrigger value="tools" className="gap-6">
            <Bot className="size-14" /> Custom tools
          </TabsTrigger>
        </TabsList>

        <TabsContent value="assistant" className="mt-20">
          <InAppAssistantPanel overview={overview} onOverview={setOverview} />
        </TabsContent>
        <TabsContent value="mcp" className="mt-20 space-y-16">
          <McpConnectionCard />
          <CustomToolMcpExports />
        </TabsContent>
        <TabsContent value="tokens" className="mt-20">
          <AccessTokensPanel />
        </TabsContent>
        <TabsContent value="tools" className="mt-20">
          <CustomToolMcpExports />
        </TabsContent>
      </Tabs>
    </div>
  );
}
