import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import {
  ChevronRight,
  ExternalLink,
  History,
  KeyRound,
  Loader2,
  Settings2,
  Sparkles,
  SquarePen,
  Text,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useServerChanges } from "@/api/live-sync";
import {
  Conversation,
  ConversationContent,
  ConversationEmpty,
  ConversationScrollButton,
  Message,
  MessageActions,
  MessageAvatar,
  MessageContent,
  MessageCopyAction,
  MessageResponse,
  ModelSelector,
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
  Suggestion,
  Suggestions,
  Tool,
  ToolApproval,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "@/components/ai-elements";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  aiApi,
  applyEvent,
  type ChatMessage,
  type ConversationSummary,
  type ModelList,
  type Overview,
  type Part,
  type ProviderId,
  streamChat,
} from "./api";
import { GenerativeUi, type UiHandlers } from "./generative-ui";
import { Markdown } from "./markdown";
import { coalesceParts, plainTextFromParts, resolveAssistantRender } from "./message-parts";
import { OpenUIRenderer } from "./openui-renderer";

const AUTO = "auto";

const GENERAL_SUGGESTIONS = [
  "What can you do in Tester?",
  "List my database connections and workbooks",
  "Show my API Client collections",
  "Which tunnel targets can I reach?",
];

const ROUTE_SUGGESTIONS: [string, string[]][] = [
  ["/databases", ["Show the tables in my workbook", "Write a query for the selected text"]],
  [
    "/api-client",
    ["List my collections and environments", "Send the health check request in my collection"],
  ],
  ["/api-studio", ["List my API workspaces", "Which endpoints does my main workspace document?"]],
  ["/tunnels", ["Which tunnels are configured and reachable?"]],
  ["/load-testing", ["Summarize my latest load-test runs"]],
  ["/tools", ["What custom tools can I run?", "Help me build a custom tool"]],
];

function suggestionsFor(path: string): string[] {
  const match = ROUTE_SUGGESTIONS.find(([prefix]) => path.startsWith(prefix));
  return [...(match?.[1] ?? []), ...GENERAL_SUGGESTIONS].slice(0, 4);
}

function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function message(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function AssistantParts({
  parts,
  live,
  handlers,
  onAnswer,
}: {
  parts: Part[];
  live: boolean;
  handlers: UiHandlers;
  onAnswer: (approvalId: string, approve: boolean, remember: boolean) => Promise<void>;
}) {
  const lastTextIndex = [...parts].reverse().findIndex((p) => p.type === "text");
  const streamingTextIndex = live && lastTextIndex >= 0 ? parts.length - 1 - lastTextIndex : -1;

  if (parts.length === 0 && live) {
    return (
      <div className="flex items-center gap-8 text-xs text-secondary">
        <Loader2 className="size-14 animate-spin text-line-selected" /> Thinking…
      </div>
    );
  }
  return (
    <div className="space-y-12">
      {parts.map((part, i) => {
        switch (part.type) {
          case "text":
            return (
              <Markdown
                key={`text-${i}`}
                text={part.text}
                streaming={i === streamingTextIndex}
                className="min-w-0"
              />
            );
          case "reasoning":
            return (
              <Reasoning key={`reasoning-${i}`} defaultOpen={live && i === parts.length - 1}>
                <ReasoningTrigger
                  isStreaming={
                    live && i === parts.length - 1 && parts[parts.length - 1]?.type === "reasoning"
                  }
                  label="Thinking"
                />
                <ReasoningContent>
                  <Markdown
                    text={part.text}
                    streaming={
                      live &&
                      i === parts.length - 1 &&
                      parts[parts.length - 1]?.type === "reasoning"
                    }
                  />
                </ReasoningContent>
              </Reasoning>
            );
          case "tool":
            return (
              <Tool
                key={part.id}
                status={part.status}
                destructive={Boolean(part.destructive || part.writes)}
              >
                <ToolHeader
                  title={part.title ?? part.name}
                  name={part.name}
                  status={part.status}
                  destructive={Boolean(part.destructive || part.writes)}
                />
                <ToolContent>
                  <ToolInput args={part.args} />
                  <ToolOutput result={part.result} error={part.error} />
                  {part.status === "awaiting_approval" && part.approvalId
                    ? (() => {
                        const approvalId = part.approvalId;
                        return (
                          <ToolApproval
                            onApprove={(remember) => onAnswer(approvalId, true, remember)}
                            onDeny={() => onAnswer(approvalId, false, false)}
                          />
                        );
                      })()
                    : null}
                </ToolContent>
              </Tool>
            );
          case "ui":
            return <GenerativeUi key={part.id} spec={part.spec} handlers={handlers} />;
          case "openui":
            return (
              <OpenUIRenderer key={part.id} ui={part.ui} mode={part.mode} handlers={handlers} />
            );
          case "action":
            return (
              <button
                key={part.id}
                type="button"
                className="flex items-center gap-4 text-[11px] text-secondary hover:text-primary"
                onClick={() => handlers.onNavigate(part.path)}
              >
                <ChevronRight className="size-11" /> Opened{" "}
                <span className="font-mono">{part.path}</span>
              </button>
            );
          case "error":
            return (
              <Alert key={`error-${i}`} variant="destructive" className="p-8">
                <AlertDescription>{part.message}</AlertDescription>
              </Alert>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}

function AssistantMessage({
  message,
  live,
  handlers,
  onAnswer,
}: {
  message: ChatMessage;
  live: boolean;
  handlers: UiHandlers;
  onAnswer: (approvalId: string, approve: boolean, remember: boolean) => Promise<void>;
}) {
  const view = resolveAssistantRender(message.parts, message.content, live);
  if (view.mode === "thinking") {
    return (
      <div className="flex items-center gap-8 text-xs text-secondary">
        <Loader2 className="size-14 animate-spin text-line-selected" /> Thinking…
      </div>
    );
  }
  const plainText = plainTextFromParts(message.parts) || message.content;
  return (
    <div className="space-y-8">
      {view.mode === "markdown" ? (
        view.text.trim() ? (
          <Markdown text={view.text} />
        ) : (
          <p className="text-sm text-secondary">No response.</p>
        )
      ) : (
        <AssistantParts parts={view.parts} live={live} handlers={handlers} onAnswer={onAnswer} />
      )}
      {!live && plainText.trim() && (
        <MessageActions>
          <MessageCopyAction content={plainText} />
        </MessageActions>
      )}
    </div>
  );
}

export function AssistantDock({ onClose, userLabel }: { onClose: () => void; userLabel?: string }) {
  const location = useLocation();
  const router = useRouter();
  const routerNavigate = useNavigate();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [models, setModels] = useState<ModelList | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [liveId, setLiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const dockRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const active = overview?.active ?? null;
  const activeInfo = overview?.providers.find((p) => p.id === active) ?? null;
  const configured = overview?.providers.filter((p) => p.configured) ?? [];
  const selectedModel = activeInfo?.model ?? AUTO;

  const refreshConversations = useCallback(async () => {
    try {
      setConversations(await aiApi.conversations());
    } catch {
      // Ignore
    }
  }, []);

  useServerChanges(["ai"], () => void refreshConversations());

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [next, list] = await Promise.all([aiApi.overview(), aiApi.conversations()]);
        if (cancelled) return;
        setOverview(next);
        setConversations(list);
      } catch (err) {
        if (!cancelled) setError(message(err, "Could not load the assistant."));
      }
    })();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!active) {
      setModels(null);
      return;
    }
    let cancelled = false;
    setModelsLoading(true);
    aiApi
      .models(active)
      .then((list) => !cancelled && setModels(list))
      .catch(() => !cancelled && setModels(null))
      .finally(() => !cancelled && setModelsLoading(false));
    return () => {
      cancelled = true;
    };
  }, [active, activeInfo?.maskedKey]);

  useEffect(() => {
    const onSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      if (sel.anchorNode && dockRef.current?.contains(sel.anchorNode)) return;
      const text = sel.toString().trim();
      if (text) setSelection(text.slice(0, 4000));
    };
    document.addEventListener("selectionchange", onSelection);
    return () => document.removeEventListener("selectionchange", onSelection);
  }, []);

  const goToPath = useCallback(
    (path: string) => {
      if (path.startsWith("/") && !path.startsWith("//")) router.history.push(path);
    },
    [router],
  );

  function stop() {
    abortRef.current?.abort();
    abortRef.current = null;
  }

  function newChat() {
    stop();
    setConversationId(null);
    setMessages([]);
    setError(null);
    inputRef.current?.focus();
  }

  async function openConversation(id: string) {
    stop();
    setError(null);
    try {
      const convo = await aiApi.conversation(id);
      setConversationId(convo.id);
      setMessages(convo.messages);
    } catch (err) {
      setError(message(err, "Could not open the conversation."));
    }
  }

  async function deleteConversation(id: string) {
    try {
      await aiApi.remove(id);
      if (id === conversationId) newChat();
      await refreshConversations();
    } catch (err) {
      setError(message(err, "Could not delete the conversation."));
    }
  }

  async function choose(provider: ProviderId, model: string) {
    try {
      setOverview(await aiApi.setPreference(provider, model));
    } catch (err) {
      setError(message(err, "Could not change the model."));
    }
  }

  async function answer(approvalId: string, approve: boolean, remember: boolean) {
    try {
      await aiApi.answer(approvalId, approve, remember);
    } catch (err) {
      setError(message(err, "Could not send your answer."));
    }
  }

  async function send(override?: string) {
    const prompt = (override ?? draft).trim();
    if (!prompt || busy) return;
    if (!active) {
      void routerNavigate({ to: "/settings", search: { tab: "ai" } });
      return;
    }
    setDraft("");
    setError(null);
    setBusy(true);
    const stamp = Date.now();
    const assistantId = `live-${stamp}`;
    setLiveId(assistantId);
    setMessages((prev) => [
      ...prev,
      { id: `user-${stamp}`, role: "user", content: prompt, parts: null },
      { id: assistantId, role: "assistant", content: "", parts: [] },
    ]);
    const controller = new AbortController();
    abortRef.current = controller;
    const attached = selection;
    setSelection("");
    try {
      await streamChat(
        {
          prompt,
          conversationId,
          provider: active,
          model: null,
          route: location.pathname,
          pageTitle: document.title,
          selection: attached || null,
        },
        controller.signal,
        (event) => {
          if (event.type === "start") {
            setConversationId(event.conversationId);
            return;
          }
          if (event.type === "done") return;
          if (event.type === "action" && event.action === "navigate") goToPath(event.path);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, parts: applyEvent(m.parts ?? [], event) } : m,
            ),
          );
        },
      );
    } catch (err) {
      if (!controller.signal.aborted) setError(message(err, "The assistant request failed."));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                parts: m.parts ? coalesceParts(m.parts) : m.parts,
                content: plainTextFromParts(m.parts) || m.content,
              }
            : m,
        ),
      );
      setBusy(false);
      setLiveId(null);
      void refreshConversations();
    }
  }

  const handlers: UiHandlers = { onPrompt: (p) => void send(p), onNavigate: goToPath };
  const userInitial = (userLabel ?? "You").trim().slice(0, 1).toUpperCase() || "U";
  const title = conversations.find((c) => c.id === conversationId)?.title ?? "Assistant";

  return (
    <aside ref={dockRef} className="flex h-full min-h-0 w-full flex-col bg-canvas">
      <header className="flex h-44 shrink-0 items-center gap-6 border-b border-line px-14 bg-canvas/80 backdrop-blur">
        <div className="size-24 rounded-lg bg-subtle border border-line/60 flex items-center justify-center text-primary shadow-2xs shrink-0">
          <Sparkles aria-hidden="true" className="size-13" />
        </div>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-primary" title={title}>
          {title}
        </p>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="New chat"
                className="size-28 rounded-lg text-secondary hover:text-primary hover:bg-subtle"
                onClick={newChat}
              >
                <SquarePen className="size-14" />
              </Button>
            }
          />
          <TooltipContent>New chat</TooltipContent>
        </Tooltip>
        <DropdownMenu onOpenChange={(open) => open && void refreshConversations()}>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Chat history"
                title="Chat history"
                className="size-28 rounded-lg text-secondary hover:text-primary hover:bg-subtle"
              >
                <History className="size-14" />
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="w-[300px]">
            <DropdownMenuLabel>Your private chats</DropdownMenuLabel>
            <div className="max-h-[360px] overflow-y-auto">
              {conversations.length === 0 && (
                <p className="px-8 py-6 text-caption text-secondary">No chats yet.</p>
              )}
              {conversations.map((c) => (
                <DropdownMenuItem
                  key={c.id}
                  className={cn("group gap-6", c.id === conversationId && "bg-subtle")}
                  onClick={() => void openConversation(c.id)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-caption text-primary">{c.title}</span>
                    <span className="block truncate text-[11px] text-secondary">
                      {ago(c.updatedAt)}
                      {c.model ? ` · ${c.model}` : ""}
                    </span>
                  </span>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`Delete ${c.title}`}
                    className="opacity-0 group-hover:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteConversation(c.id);
                    }}
                  >
                    <Trash2 />
                  </Button>
                </DropdownMenuItem>
              ))}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="AI and MCP settings"
                className="size-28 rounded-lg text-secondary hover:text-primary hover:bg-subtle"
                onClick={() => void routerNavigate({ to: "/settings", search: { tab: "ai" } })}
              >
                <Settings2 className="size-14" />
              </Button>
            }
          />
          <TooltipContent>Settings → AI &amp; MCP</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Close assistant"
                className="size-28 rounded-lg text-secondary hover:text-primary hover:bg-subtle"
                onClick={onClose}
              >
                <X className="size-14" />
              </Button>
            }
          />
          <TooltipContent>Close (Ctrl+J)</TooltipContent>
        </Tooltip>
      </header>

      {overview === null ? (
        <div className="space-y-8 p-12">
          <Skeleton className="h-16 w-2/3" />
          <Skeleton className="h-16 w-1/2" />
          {error && <p className="text-caption text-line-error">{error}</p>}
        </div>
      ) : (
        <>
          <Conversation className="flex-1 min-h-0 bg-canvas">
            <ConversationContent>
              {!active && (
                <Card className="border-dashed shadow-none my-4">
                  <CardHeader className="gap-4 p-12">
                    <CardTitle className="flex items-center gap-6 text-caption">
                      <KeyRound className="size-14" /> Connect a model
                    </CardTitle>
                    <CardDescription className="text-[11px]">
                      Add an OpenAI, Anthropic, Cursor, or compatible endpoint key in Settings
                      before chatting. Lowest cost models are selected by default.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="p-12 pt-0">
                    <Button
                      size="sm"
                      className="w-full"
                      onClick={() =>
                        void routerNavigate({ to: "/settings", search: { tab: "ai" } })
                      }
                    >
                      Open AI &amp; MCP settings <ExternalLink className="size-12" />
                    </Button>
                  </CardContent>
                </Card>
              )}

              {messages.length === 0 && (
                <ConversationEmpty
                  title="Ask anything, do anything."
                  description="The assistant can query databases, call APIs, inspect tunnels, run tests, and execute custom tools with your permissions."
                >
                  <div className="w-full pt-12">
                    <p className="text-xs font-semibold text-secondary mb-8 text-left">
                      Suggested prompts:
                    </p>
                    <Suggestions>
                      {suggestionsFor(location.pathname).map((s) => (
                        <Suggestion
                          key={s}
                          suggestion={s}
                          icon={<Sparkles className="size-13" />}
                          onSelectPrompt={(p) => void send(p)}
                        />
                      ))}
                    </Suggestions>
                  </div>
                </ConversationEmpty>
              )}

              {messages.map((m) => (
                <div key={m.id} className="w-full">
                  {m.role === "user" ? (
                    <Message variant="user">
                      <MessageContent variant="user">{m.content}</MessageContent>
                      <MessageAvatar variant="user" fallback={userInitial} />
                    </Message>
                  ) : (
                    <Message variant="assistant">
                      <MessageAvatar variant="assistant" />
                      <MessageContent variant="assistant">
                        <MessageResponse>
                          <AssistantMessage
                            message={m}
                            live={m.id === liveId}
                            handlers={handlers}
                            onAnswer={answer}
                          />
                        </MessageResponse>
                      </MessageContent>
                    </Message>
                  )}
                </div>
              ))}
            </ConversationContent>
            <ConversationScrollButton />
          </Conversation>

          <div className="shrink-0 border-t border-line/60 p-14 bg-canvas/80 backdrop-blur">
            {error && (
              <Alert variant="destructive" className="mb-8 p-10">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {selection && (
              <div className="mb-8 flex items-center gap-6">
                <Badge variant="secondary" className="min-w-0 max-w-full">
                  <Text className="size-11 shrink-0" />
                  <span className="truncate">Selection · {selection.length} chars</span>
                  <button
                    type="button"
                    aria-label="Remove selection"
                    onClick={() => setSelection("")}
                  >
                    <X className="size-11" />
                  </button>
                </Badge>
              </div>
            )}
            <PromptInput
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <PromptInputBody>
                <PromptInputTextarea
                  ref={inputRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onSubmitText={() => void send()}
                  placeholder={
                    active
                      ? "Ask or tell the assistant to do something…"
                      : "Set up a provider in Settings first…"
                  }
                />
              </PromptInputBody>
              <PromptInputFooter>
                <PromptInputTools>
                  <ModelSelector
                    provider={active}
                    providers={configured}
                    onProviderChange={(p) => {
                      const info = overview.providers.find((x) => x.id === p);
                      void choose(p as ProviderId, info?.model ?? AUTO);
                    }}
                    selectedModel={selectedModel}
                    autoModelName={models?.auto}
                    models={models?.models ?? []}
                    isLoading={modelsLoading}
                    onModelChange={(m) => active && void choose(active, m)}
                  />
                </PromptInputTools>
                <PromptInputSubmit
                  isStreaming={busy}
                  onStop={stop}
                  disabled={!draft.trim() && !busy}
                />
              </PromptInputFooter>
            </PromptInput>
          </div>
        </>
      )}
    </aside>
  );
}
