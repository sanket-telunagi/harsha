import {
  Check,
  ChevronDown,
  Code2,
  Copy,
  Edit2,
  Eye,
  EyeOff,
  FileUp,
  Globe,
  HelpCircle,
  History,
  Lock,
  LockOpen,
  Network,
  Plus,
  RotateCw,
  Save,
  Send,
  Shield,
  Sparkles,
  Square,
  Target,
  Trash2,
  Variable,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fieldClass, Input, Label } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsPanel as TabsContent, TabsIndicator, TabsList, TabsTab } from "@ui-sdk/react/tabs";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type {
  AuthConfig,
  AuthType,
  BodyType,
  CollectionDetail,
  EnvironmentDetail,
  EnvironmentSummary,
  EnvironmentVariable,
  HttpMethod,
  KeyValue,
  RequestData,
} from "../api";
import { HTTP_METHODS } from "../api";
import {
  BODY_TYPES,
  type DraftTab,
  formatBytes,
  looksLikeCurl,
  METHOD_COLORS,
  mergeParams,
  parseCurl,
  parseFormRows,
  parseQuery,
  serializeFormRows,
  toSnippet,
  urlWithParams,
} from "../model";
import { CodeEditor } from "./code-editor";
import { KvSection } from "./kv-section";
import { type KvRow, KvTable } from "./kv-table";
import { ScriptEditorPanel } from "./script-editor-panel";
import { VariableInput } from "./variables";

const authField = cn(fieldClass, "h-32 px-10 font-mono text-caption");

export interface TunnelOption {
  value: string;
  label: string;
  group: string;
}

type EditorTab =
  | "params"
  | "body"
  | "headers"
  | "auth"
  | "pre-request"
  | "post-request"
  | "variables"
  | "settings";

export interface RequestEditorProps {
  tab: DraftTab;
  sending: boolean;
  canSave: boolean;
  missingVariables: string[];
  tunnelOptions: TunnelOption[];
  recentUrls?: string[];
  environments?: EnvironmentSummary[];
  activeEnvId?: string | null;
  activeEnvironment?: EnvironmentDetail | null;
  sessionVars?: Record<string, string>;
  activeCollection?: CollectionDetail | null;
  onSelectEnvironment?: (id: string | null) => void;
  onUpdateEnvironmentVariables?: (variables: EnvironmentVariable[]) => Promise<void>;
  onUpdateCollectionVariables?: (collectionId: string, variables: KeyValue[]) => Promise<void>;
  onOpenVariables?: () => void;
  onOpenTunnelWizard?: () => void;
  onChange: (key: string, patch: Partial<DraftTab>) => void;
  onSend: () => void;
  onCancel: () => void;
  onSave: () => void;
  onShowCode: () => void;
}

export const RequestEditor = memo(function RequestEditor({
  tab,
  sending,
  canSave,
  missingVariables,
  tunnelOptions,
  recentUrls,
  environments,
  activeEnvId,
  activeEnvironment,
  sessionVars,
  activeCollection,
  onSelectEnvironment,
  onUpdateEnvironmentVariables,
  onUpdateCollectionVariables,
  onOpenVariables,
  onOpenTunnelWizard,
  onChange,
  onSend,
  onCancel,
  onSave,
  onShowCode,
}: RequestEditorProps) {
  const [section, setSection] = useState<EditorTab>("params");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedSuggestionIndex, setSelectedSuggestionIndex] = useState(-1);
  const [copiedCurl, setCopiedCurl] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);

  const { key, data } = tab;

  const patch = useCallback((p: Partial<DraftTab>) => onChange(key, p), [key, onChange]);
  const patchData = useCallback(
    (p: Partial<RequestData>) => onChange(key, { data: { ...data, ...p } }),
    [key, data, onChange],
  );

  const route = data.tunnel_target_id
    ? `target:${data.tunnel_target_id}`
    : data.tunnel_id
      ? `tunnel:${data.tunnel_id}`
      : "direct";

  const setRoute = useCallback(
    (value: string) => {
      if (value === "__add_tunnel__") {
        onOpenTunnelWizard?.();
        return;
      }
      if (value.startsWith("target:"))
        patchData({ tunnel_target_id: value.slice(7), tunnel_id: null });
      else if (value.startsWith("tunnel:"))
        patchData({ tunnel_id: value.slice(7), tunnel_target_id: null });
      else patchData({ tunnel_id: null, tunnel_target_id: null });
    },
    [patchData, onOpenTunnelWizard],
  );

  const activeRouteLabel = useMemo(() => {
    if (route === "direct") return "Direct";
    const opt = tunnelOptions.find((o) => o.value === route);
    if (!opt) return route;
    if (route.startsWith("tunnel:")) {
      return opt.label.split(" · ")[0]?.split(" (")[0] ?? opt.label;
    }
    return opt.label.split(" (")[0]?.split(" · ")[0] ?? opt.label;
  }, [route, tunnelOptions]);

  const groups = useMemo(() => {
    const map = new Map<string, TunnelOption[]>();
    for (const o of tunnelOptions) map.set(o.group, [...(map.get(o.group) ?? []), o]);
    return [...map.entries()];
  }, [tunnelOptions]);

  const setUrl = (url: string) => {
    patch({ url, data: { ...data, params: mergeParams(url, data.params) } });
  };

  const pasteUrl = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (!looksLikeCurl(text)) return;
    const imported = parseCurl(text);
    if (imported) {
      e.preventDefault();
      patch(imported);
    }
  };

  const setParams = (rows: KvRow[]) => {
    const params = rows.map((r) => ({
      key: r.key,
      value: r.value,
      enabled: r.enabled,
      description: r.description ?? null,
    }));
    patch({ url: urlWithParams(tab.url, params), data: { ...data, params } });
  };

  const onCopyCurl = useCallback(() => {
    const curl = toSnippet(tab, "curl");
    navigator.clipboard.writeText(curl);
    setCopiedCurl(true);
    toast.success("cURL command copied to clipboard");
    setTimeout(() => setCopiedCurl(false), 2000);
  }, [tab]);

  const pathVariables = useMemo(() => {
    const matches = tab.url.match(/(?::([a-zA-Z0-9_]+))|(?:\{([a-zA-Z0-9_]+)\})/g);
    if (!matches) return [];
    const list: string[] = [];
    for (const m of matches) {
      const name = m.startsWith(":") ? m.slice(1) : m.slice(1, -1);
      if (name && !list.includes(name)) list.push(name);
    }
    return list;
  }, [tab.url]);

  // Autocomplete suggestions
  const allSuggestions = useMemo(() => {
    const list = recentUrls && recentUrls.length > 0 ? [...recentUrls] : [];
    if (!list.includes("https://jsonplaceholder.typicode.com/todos/10")) {
      list.push("https://jsonplaceholder.typicode.com/todos/10");
    }
    return list;
  }, [recentUrls]);

  const matchingSuggestions = useMemo(() => {
    const query = tab.url.trim().toLowerCase();
    if (!query) return allSuggestions.slice(0, 8);
    const filtered = allSuggestions.filter((u) => u.toLowerCase().includes(query));
    if (filtered.length === 0 && !query.startsWith("http")) {
      return allSuggestions.slice(0, 6);
    }
    return filtered.slice(0, 8);
  }, [allSuggestions, tab.url]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    }
    if (showSuggestions) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showSuggestions]);

  const headerRows = useMemo<KvRow[]>(
    () => data.headers.map((h) => ({ key: h.name, value: h.value, enabled: h.enabled })),
    [data.headers],
  );
  const paramRows = data.params as KvRow[];

  const enabledHeaders = data.headers.filter((h) => h.enabled && h.name).length;
  const enabledParams = parseQuery(tab.url).length;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-canvas">
      {/* Top Send/Save & URL Bar */}
      <div className="relative z-10 flex min-w-0 shrink-0 items-center gap-10 border-b border-line/70 bg-canvas px-14 py-10">
        {/* Method selector & URL Input Group */}
        <div
          ref={containerRef}
          className="relative z-10 flex min-w-0 flex-1 items-center rounded-xl border border-line/80 bg-field shadow-2xs transition-all hover:border-line focus-within:border-line-focus focus-within:ring-2 focus-within:ring-line-focus/20"
        >
          <Select value={tab.method} onValueChange={(m) => patch({ method: m as HttpMethod })}>
            <SelectTrigger
              className={cn(
                "h-40 w-auto min-w-[110px] shrink-0 gap-6 rounded-none bg-transparent px-12 font-mono text-body font-semibold hover:bg-subtle/50 focus:ring-0",
                METHOD_COLORS[tab.method],
              )}
              style={{
                height: 40,
                minWidth: 110,
                borderTop: "none",
                borderBottom: "none",
                borderLeft: "none",
                borderRight: "1px solid var(--color-line)",
                borderRadius: 0,
                boxShadow: "none",
                background: "transparent",
              }}
            >
              <SelectValue className="overflow-visible whitespace-nowrap">{tab.method}</SelectValue>
            </SelectTrigger>
            <SelectContent align="start" side="bottom" className="w-130">
              {HTTP_METHODS.map((m) => (
                <SelectItem
                  key={m}
                  value={m}
                  className={cn("font-mono text-body font-semibold", METHOD_COLORS[m])}
                >
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="relative min-w-0 flex-1">
            <VariableInput
              ref={urlInputRef}
              wrapperClassName="w-full"
              value={tab.url}
              onChange={(e) => {
                setUrl(e.target.value);
                setShowSuggestions(true);
                setSelectedSuggestionIndex(-1);
              }}
              onFocus={() => setShowSuggestions(true)}
              onPaste={pasteUrl}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (
                    showSuggestions &&
                    selectedSuggestionIndex >= 0 &&
                    selectedSuggestionIndex < matchingSuggestions.length
                  ) {
                    setUrl(matchingSuggestions[selectedSuggestionIndex]!);
                    setShowSuggestions(false);
                  } else {
                    setShowSuggestions(false);
                    onSend();
                  }
                } else if (e.key === "ArrowDown") {
                  if (showSuggestions && matchingSuggestions.length > 0) {
                    e.preventDefault();
                    setSelectedSuggestionIndex((prev) =>
                      prev < matchingSuggestions.length - 1 ? prev + 1 : 0,
                    );
                  }
                } else if (e.key === "ArrowUp") {
                  if (showSuggestions && matchingSuggestions.length > 0) {
                    e.preventDefault();
                    setSelectedSuggestionIndex((prev) =>
                      prev > 0 ? prev - 1 : matchingSuggestions.length - 1,
                    );
                  }
                } else if (e.key === "Escape") {
                  setShowSuggestions(false);
                }
              }}
              placeholder="https://jsonplaceholder.typicode.com/todos/10"
              className="h-40 w-full min-w-0 border-0 bg-transparent px-12 font-sans text-body text-primary outline-none placeholder:text-placeholder"
              spellCheck={false}
              autoComplete="off"
              aria-label="Request URL"
            />

            {showSuggestions && matchingSuggestions.length > 0 && (
              <div
                ref={suggestionsRef}
                className="absolute left-0 right-0 top-full z-[999] mt-6 max-h-[340px] overflow-y-auto overflow-x-hidden rounded-xl border border-line bg-canvas p-6 text-primary shadow-2xl opacity-100 ring-1 ring-black/10 dark:ring-white/10 [scrollbar-width:thin]"
                style={{ backgroundColor: "var(--color-canvas, #ffffff)", opacity: 1 }}
              >
                <div className="flex items-center justify-between px-8 py-5 mb-4 text-[11px] font-semibold uppercase tracking-wider text-secondary border-b border-line">
                  <span className="flex items-center gap-6">
                    <History className="size-12 text-secondary" />
                    <span>Recent Endpoints</span>
                  </span>
                  <span className="text-[10.5px] lowercase font-normal text-secondary/70">use ↑↓ to navigate</span>
                </div>
                {matchingSuggestions.map((suggestionUrl, index) => {
                  const isSelected = index === selectedSuggestionIndex;

                  return (
                    <Tooltip key={suggestionUrl} delayDuration={80}>
                      <TooltipTrigger
                        render={
                          <div
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setUrl(suggestionUrl);
                              setShowSuggestions(false);
                            }}
                            onMouseEnter={() => setSelectedSuggestionIndex(index)}
                            className={cn(
                              "group/item flex cursor-pointer items-center justify-between gap-10 rounded-lg px-10 py-7 text-[12px] font-mono transition-colors w-full",
                              isSelected
                                ? "bg-action/10 text-action font-medium"
                                : "text-primary hover:bg-subtle/80 hover:text-primary"
                            )}
                          >
                            <span className="truncate font-sans text-[12px] leading-snug select-none">
                              {suggestionUrl}
                            </span>
                          </div>
                        }
                      />
                      <TooltipContent side="right" sideOffset={8} className="max-w-[520px] font-mono text-[11px]">
                        {suggestionUrl}
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
              </div>
            )}
          </div>

          {/* Network Route / Tunnel / Proxy Selector */}
          <div className="shrink-0 border-l border-line">
            <Select value={route} onValueChange={setRoute}>
              <SelectTrigger
                className={cn(
                  "h-40 w-auto min-w-120 max-w-220 cursor-pointer gap-6 bg-transparent px-12 text-label font-medium hover:bg-subtle/50",
                  route === "direct" ? "text-secondary" : "font-semibold text-primary",
                )}
                style={{
                  height: 40,
                  border: "none",
                  borderRadius: 0,
                  boxShadow: "none",
                  background: "transparent",
                }}
                title={`Network routing: ${activeRouteLabel}`}
              >
                <div className="flex items-center gap-6 min-w-0 truncate">
                  {route === "direct" ? (
                    <Globe className="size-14 shrink-0 text-secondary" />
                  ) : route.startsWith("tunnel:") ? (
                    <Shield className="size-14 shrink-0 text-[#3730a3]" />
                  ) : (
                    <Target className="size-14 shrink-0 text-[#047857]" />
                  )}
                  <span className="truncate">{activeRouteLabel}</span>
                </div>
              </SelectTrigger>
              <SelectContent align="end" side="bottom" className="w-280">
                <SelectItem value="direct" className="text-caption">
                  <div className="flex items-center gap-8 py-2">
                    <Globe className="size-14 text-secondary shrink-0" />
                    <div className="flex flex-col text-left">
                      <span className="font-medium text-primary">Direct (Default)</span>
                      <span className="text-caption text-secondary">
                        Direct egress from server (no tunnel)
                      </span>
                    </div>
                  </div>
                </SelectItem>

                {groups.length > 0 ? (
                  groups.map(([group, options]) => (
                    <SelectGroup key={group}>
                      <SelectSeparator />
                      <SelectLabel className="text-eyebrow uppercase text-secondary/70 px-8 py-4">
                        {group}
                      </SelectLabel>
                      {options.map((o) => (
                        <SelectItem key={o.value} value={o.value} className="text-caption">
                          <div className="flex items-center gap-8 py-1">
                            {o.value.startsWith("tunnel:") ? (
                              <Shield className="size-14 shrink-0 text-[#3730a3]" />
                            ) : (
                              <Target className="size-14 shrink-0 text-[#047857]" />
                            )}
                            <div className="flex flex-col min-w-0">
                              <span className="truncate font-sans font-medium text-primary">
                                {o.label}
                              </span>
                            </div>
                          </div>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))
                ) : (
                  <>
                    <SelectSeparator />
                    <div className="px-12 py-8 text-caption text-secondary/80">
                      No SSH tunnels or proxies configured yet.
                    </div>
                  </>
                )}

                {onOpenTunnelWizard && (
                  <>
                    <SelectSeparator />
                    <SelectItem
                      value="__add_tunnel__"
                      className="text-caption text-secondary hover:text-primary cursor-pointer font-medium"
                    >
                      <div className="flex items-center gap-8 py-1">
                        <Plus className="size-13 text-secondary" />
                        <span>Configure Tunnels & Proxies...</span>
                      </div>
                    </SelectItem>
                  </>
                )}
              </SelectContent>
            </Select>
          </div>
        </div>

        {sending ? (
          <Button
            variant="secondary"
            onClick={onCancel}
            className="h-40 min-w-96 shrink-0 px-16 text-body"
          >
            <Square className="size-12 fill-current" />
            Cancel
          </Button>
        ) : (
          <DropdownMenu>
            <div className="btn-gloss-primary inline-flex shrink-0 items-center overflow-hidden rounded-xl text-on-action shadow-xs">
              <button
                type="button"
                onClick={() => {
                  setShowSuggestions(false);
                  onSend();
                }}
                disabled={!tab.url.trim()}
                className="flex h-40 items-center gap-6 px-16 pr-8 text-body font-medium transition-colors disabled:pointer-events-none disabled:opacity-50"
                title="Send (Ctrl+Enter)"
              >
                Send
              </button>
              <DropdownMenuTrigger
                className="flex h-40 items-center justify-center border-l border-white/20 px-8 text-white/90 transition-colors hover:text-white"
                title="Send options"
              >
                <ChevronDown className="size-14" />
              </DropdownMenuTrigger>
            </div>
            <DropdownMenuContent align="end" className="w-180">
              <DropdownMenuItem
                onClick={() => {
                  setShowSuggestions(false);
                  onSend();
                }}
                disabled={!tab.url.trim()}
              >
                <Send className="mr-8 size-14 text-secondary" />
                <span>Send Request</span>
                <span className="ml-auto text-eyebrow text-secondary">Ctrl+↵</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onCopyCurl}>
                {copiedCurl ? (
                  <Check className="mr-8 size-14 text-primary" />
                ) : (
                  <Code2 className="mr-8 size-14 text-secondary" />
                )}
                <span>{copiedCurl ? "Copied cURL!" : "Copy as cURL"}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <DropdownMenu>
          <div className="inline-flex shrink-0 items-center overflow-hidden rounded-control border border-line bg-canvas text-primary shadow-xs transition-colors hover:bg-subtle">
            <button
              type="button"
              onClick={onSave}
              disabled={!canSave}
              className="flex h-40 items-center gap-6 px-12 pr-6 text-body font-medium transition-colors disabled:pointer-events-none disabled:opacity-50"
              title={canSave ? "Save (Ctrl+S)" : "You have read-only access to this collection"}
            >
              <Save className="size-14 text-secondary" />
              <span>Save</span>
            </button>
            <DropdownMenuTrigger
              disabled={!canSave}
              className="flex h-40 items-center justify-center border-l border-line px-8 text-secondary transition-colors hover:text-primary disabled:opacity-50"
              title="Save options"
            >
              <ChevronDown className="size-14" />
            </DropdownMenuTrigger>
          </div>
          <DropdownMenuContent align="end" className="w-180">
            <DropdownMenuItem onClick={onSave} disabled={!canSave}>
              <Save className="mr-8 size-14 text-secondary" />
              <span>Save</span>
              <span className="ml-auto text-eyebrow text-secondary">Ctrl+S</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onSave} disabled={!canSave}>
              <FileUp className="mr-8 size-14 text-secondary" />
              <span>Save As...</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onShowCode}>
              <Code2 className="mr-8 size-14 text-secondary" />
              <span>Generate Code</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {missingVariables.length > 0 && (
        <div className="border-b border-line bg-[#f59e0b]/8 px-10 py-4 text-caption text-[#92400e] dark:text-[#fbbf24]">
          Unresolved variables:{" "}
          <span className="font-mono">{missingVariables.map((v) => `{{${v}}}`).join(", ")}</span> —
          pick an environment or define them on the collection.
        </div>
      )}

      <Tabs
        value={section}
        onValueChange={(v) => setSection(v as EditorTab)}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <div className="flex h-40 min-w-0 shrink-0 items-center justify-between gap-12 overflow-hidden border-b border-line px-12">
          <TabsList className="relative flex h-full w-auto min-w-0 shrink flex-nowrap whitespace-nowrap items-center gap-12 sm:gap-16 overflow-x-auto overflow-y-hidden no-scrollbar">
            <TabsTab value="params" className="inline-flex h-full items-center gap-5 text-body font-medium whitespace-nowrap shrink-0 text-secondary hover:text-primary data-[active]:text-primary data-[active]:font-semibold transition-colors cursor-pointer">
              Parameters {enabledParams > 0 && <Count n={enabledParams} />}
            </TabsTab>
            <TabsTab value="body" className="inline-flex h-full items-center gap-5 text-body font-medium whitespace-nowrap shrink-0 text-secondary hover:text-primary data-[active]:text-primary data-[active]:font-semibold transition-colors cursor-pointer">
              Body {data.body_type !== "none" && <span className="size-8 rounded-full bg-action" />}
            </TabsTab>
            <TabsTab value="headers" className="inline-flex h-full items-center gap-5 text-body font-medium whitespace-nowrap shrink-0 text-secondary hover:text-primary data-[active]:text-primary data-[active]:font-semibold transition-colors cursor-pointer">
              Headers {enabledHeaders > 0 && <Count n={enabledHeaders} />}
            </TabsTab>
            <TabsTab value="auth" className="inline-flex h-full items-center gap-5 text-body font-medium whitespace-nowrap shrink-0 text-secondary hover:text-primary data-[active]:text-primary data-[active]:font-semibold transition-colors cursor-pointer">
              Authorization{" "}
              {data.auth.type !== "none" && data.auth.type !== "inherit" && (
                <span className="size-8 rounded-full bg-action" />
              )}
            </TabsTab>
            <TabsTab value="pre-request" className="inline-flex h-full items-center gap-6 text-body font-medium whitespace-nowrap shrink-0 text-secondary hover:text-primary data-[active]:text-primary data-[active]:font-semibold transition-colors cursor-pointer">
              Pre-request Script
              {Boolean(data.pre_request_script?.trim()) && (
                <span className="size-6 rounded-full bg-indigo-500 dark:bg-indigo-400 shrink-0" />
              )}
            </TabsTab>
            <TabsTab value="post-request" className="inline-flex h-full items-center gap-6 text-body font-medium whitespace-nowrap shrink-0 text-secondary hover:text-primary data-[active]:text-primary data-[active]:font-semibold transition-colors cursor-pointer">
              Post-request Script
              {Boolean(data.post_request_script?.trim()) && (
                <span className="size-6 rounded-full bg-indigo-500 dark:bg-indigo-400 shrink-0" />
              )}
            </TabsTab>
            <TabsTab value="settings" className="inline-flex h-full items-center gap-5 text-body font-medium whitespace-nowrap shrink-0 text-secondary hover:text-primary data-[active]:text-primary data-[active]:font-semibold transition-colors cursor-pointer">
              Settings
            </TabsTab>
            <TabsIndicator className="pointer-events-none absolute -bottom-px left-[var(--active-tab-left)] h-[2px] w-[var(--active-tab-width)] rounded-full bg-primary transition-[left,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none" />
          </TabsList>

          <TabsList className="relative flex h-full w-auto shrink-0 items-center overflow-hidden no-scrollbar">
            <TabsTab
              value="variables"
              className="inline-flex h-full items-center gap-4 text-body font-medium text-secondary hover:text-primary data-[active]:text-primary data-[active]:font-semibold transition-colors cursor-pointer"
            >
              Variables
              {missingVariables.length > 0 && (
                <span
                  className="size-6 rounded-full bg-[#B42318]"
                  title={`${missingVariables.length} unresolved variables`}
                />
              )}
            </TabsTab>
            <TabsIndicator className="pointer-events-none absolute -bottom-px left-[var(--active-tab-left)] h-[2px] w-[var(--active-tab-width)] rounded-full bg-primary transition-[left,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none" />
          </TabsList>
        </div>

        <TabsContent
          value="params"
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-width:thin]"
        >
          <KvSection
            title="Query Parameters"
            className="w-full"
            rows={paramRows}
            onChange={setParams}
            keyPlaceholder="Key"
            valuePlaceholder="Value"
            descriptionPlaceholder="Description"
            allowDescription
            helpUrl="https://en.wikipedia.org/wiki/Query_string"
            hint={
              <span>
                Enabled parameters live in the URL. Use{" "}
                <code className="rounded bg-amber-500/10 px-5 py-1 font-mono text-caption font-medium text-amber-600 dark:text-amber-400">
                  {"{{name}}"}
                </code>{" "}
                for variables.
              </span>
            }
          />

          {pathVariables.length > 0 && (
            <div className="flex flex-col border-t border-line w-full">
              <div className="flex shrink-0 items-center justify-between gap-8 border-b border-line bg-canvas px-12 py-7">
                <span className="text-[13px] font-semibold text-secondary">Path Variables</span>
              </div>
              <div className="min-w-0 w-full">
                <table className="w-full table-fixed border-collapse text-body">
                  <thead className="border-b border-line bg-subtle/20 text-left text-caption uppercase text-secondary">
                    <tr>
                      <th className="w-[34%] px-12 py-6 text-[12px] font-semibold">Parameter</th>
                      <th className="px-12 py-6 text-[12px] font-semibold">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pathVariables.map((name) => (
                      <tr key={name} className="border-b border-line last:border-b-0 h-32">
                        <td className="break-all px-12 py-6 font-mono text-[13px] font-medium text-primary">
                          :{name}
                        </td>
                        <td className="px-12 py-6 text-caption text-secondary">
                          Parsed from URL path
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </TabsContent>

        <TabsContent
          value="headers"
          className="mt-0 min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-width:thin]"
        >
          <KvSection
            title="Headers"
            className="w-full"
            rows={headerRows}
            onChange={(rows) =>
              patchData({
                headers: rows.map((r) => ({
                  name: r.key,
                  value: r.value,
                  enabled: r.enabled,
                  description: r.description ?? null,
                })),
              })
            }
            keyPlaceholder="Header"
            valuePlaceholder="Value"
            descriptionPlaceholder="Description"
            allowDescription
            helpUrl="https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers"
          />

          <p className="shrink-0 border-t border-line px-16 py-8 text-caption text-secondary">
            Collection headers are added automatically; a header here with the same name overrides
            them.
          </p>
        </TabsContent>

        <TabsContent value="body" className="mt-0 flex min-h-0 flex-1 flex-col">
          <BodyEditor
            data={data}
            onChange={patchData}
            onSend={onSend}
            onSave={onSave}
            method={tab.method}
          />
        </TabsContent>

        <TabsContent value="auth" className="mt-0 min-h-0 flex-1 overflow-auto p-10">
          <AuthEditor
            auth={data.auth}
            onChange={(auth) => patchData({ auth })}
            inCollection={tab.collectionId !== null}
          />
        </TabsContent>

        <TabsContent
          value="pre-request"
          className="mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          <ScriptEditorPanel
            type="pre-request"
            value={data.pre_request_script ?? ""}
            onChange={(val) => patchData({ pre_request_script: val })}
            onSend={onSend}
            onSave={onSave}
          />
        </TabsContent>

        <TabsContent
          value="post-request"
          className="mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          <ScriptEditorPanel
            type="post-request"
            value={data.post_request_script ?? ""}
            onChange={(val) => patchData({ post_request_script: val })}
            onSend={onSend}
            onSave={onSave}
          />
        </TabsContent>

        <TabsContent
          value="variables"
          className="mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          <VariablesEditor
            environments={environments}
            activeEnvId={activeEnvId}
            activeEnvironment={activeEnvironment}
            sessionVars={sessionVars}
            activeCollection={activeCollection}
            missingVariables={missingVariables}
            onSelectEnvironment={onSelectEnvironment}
            onUpdateEnvironmentVariables={onUpdateEnvironmentVariables}
            onUpdateCollectionVariables={onUpdateCollectionVariables}
            onOpenManageEnvironments={onOpenVariables}
          />
        </TabsContent>

        <TabsContent value="settings" className="mt-0 min-h-0 flex-1 overflow-auto p-10">
          <SettingsEditor data={data} onChange={patchData} tunnelOptions={tunnelOptions} />
        </TabsContent>
      </Tabs>
    </div>
  );
});

function VariablesEditor({
  environments,
  activeEnvId,
  activeEnvironment,
  sessionVars,
  activeCollection,
  missingVariables,
  onSelectEnvironment,
  onUpdateEnvironmentVariables,
  onUpdateCollectionVariables,
  onOpenManageEnvironments,
}: {
  environments?: EnvironmentSummary[];
  activeEnvId?: string | null;
  activeEnvironment?: EnvironmentDetail | null;
  sessionVars?: Record<string, string>;
  activeCollection?: CollectionDetail | null;
  missingVariables: string[];
  onSelectEnvironment?: (id: string | null) => void;
  onUpdateEnvironmentVariables?: (variables: EnvironmentVariable[]) => Promise<void>;
  onUpdateCollectionVariables?: (collectionId: string, variables: KeyValue[]) => Promise<void>;
  onOpenManageEnvironments?: () => void;
}) {
  const [envRows, setEnvRows] = useState<KvRow[]>([]);
  const [isEnvDirty, setIsEnvDirty] = useState(false);
  const [savingEnv, setSavingEnv] = useState(false);

  const [colRows, setColRows] = useState<KvRow[]>([]);
  const [isColDirty, setIsColDirty] = useState(false);
  const [savingCol, setSavingCol] = useState(false);

  useEffect(() => {
    if (activeEnvironment) {
      setEnvRows(
        activeEnvironment.variables.map((v) => ({
          key: v.key,
          value: v.value,
          enabled: v.enabled,
          secret: v.secret,
        })),
      );
      setIsEnvDirty(false);
    } else {
      setEnvRows([]);
      setIsEnvDirty(false);
    }
  }, [activeEnvironment]);

  useEffect(() => {
    if (activeCollection) {
      setColRows(
        activeCollection.content.variables.map((v) => ({
          key: v.key,
          value: v.value,
          enabled: v.enabled,
          description: v.description ?? null,
        })),
      );
      setIsColDirty(false);
    } else {
      setColRows([]);
      setIsColDirty(false);
    }
  }, [activeCollection]);

  const handleSaveEnv = async () => {
    if (!onUpdateEnvironmentVariables) return;
    setSavingEnv(true);
    try {
      await onUpdateEnvironmentVariables(
        envRows
          .filter((r) => r.key.trim() || r.value.trim())
          .map((r) => ({
            key: r.key.trim(),
            value: r.value,
            enabled: r.enabled,
            secret: Boolean(r.secret),
          })),
      );
      setIsEnvDirty(false);
    } finally {
      setSavingEnv(false);
    }
  };

  const handleSaveCol = async () => {
    if (!activeCollection || !onUpdateCollectionVariables) return;
    setSavingCol(true);
    try {
      await onUpdateCollectionVariables(
        activeCollection.summary.id,
        colRows
          .filter((r) => r.key.trim() || r.value.trim())
          .map((r) => ({
            key: r.key.trim(),
            value: r.value,
            enabled: r.enabled,
            description: r.description ?? null,
          })),
      );
      setIsColDirty(false);
    } finally {
      setSavingCol(false);
    }
  };

  const readOnlyEnv =
    activeEnvironment?.summary.access === "read" && !activeEnvironment?.summary.can_manage;
  const secretValuesOnly = activeEnvironment?.summary.access === "read";

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
      {/* Top Environment Bar */}
      <div className="flex shrink-0 items-center justify-between gap-12 border-b border-line bg-canvas px-16 py-8">
        <div className="flex items-center gap-10">
          <span className="text-label-small font-medium text-secondary">Active Environment:</span>
          <Select
            value={activeEnvId ?? "none"}
            onValueChange={(v) => onSelectEnvironment?.(v === "none" ? null : v)}
          >
            <SelectTrigger className="h-28 w-180 border-line bg-canvas text-caption">
              <SelectValue placeholder="No environment" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No environment</SelectItem>
              {environments?.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {onOpenManageEnvironments && (
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenManageEnvironments}
            className="h-28 text-caption gap-6"
          >
            <Variable className="size-12 text-secondary" />
            Manage Environments
          </Button>
        )}
      </div>

      {/* Unresolved Variables Banner */}
      {missingVariables.length > 0 && (
        <div className="border-b border-line bg-[#f59e0b]/10 px-16 py-8 text-caption text-[#92400e] dark:text-[#fbbf24]">
          <div className="flex items-center justify-between gap-8 flex-wrap">
            <div className="flex items-center gap-6">
              <span className="font-semibold">Unresolved variables in this request:</span>
              <div className="flex flex-wrap gap-4">
                {missingVariables.map((v) => (
                  <span
                    key={v}
                    className="rounded bg-[#f59e0b]/20 px-6 py-1 font-mono font-medium text-caption"
                  >
                    {"{{" + v + "}}"}
                  </span>
                ))}
              </div>
            </div>
            {activeEnvironment && (
              <div className="flex items-center gap-4">
                {missingVariables.map((v) => (
                  <Button
                    key={v}
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      setEnvRows((prev) => [
                        ...prev,
                        { key: v, value: "", enabled: true, secret: false },
                      ]);
                      setIsEnvDirty(true);
                    }}
                    className="h-22 px-6 text-caption gap-4 bg-canvas/80"
                  >
                    <Plus className="size-10" />
                    Add {v}
                  </Button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Environment Variables Section */}
      {activeEnvironment ? (
        <div className="shrink-0 w-full min-w-0">
          <KvSection
            title={`${activeEnvironment.summary.name} Variables`}
            className="w-full"
            rows={envRows}
            onChange={(next) => {
              setEnvRows(next);
              setIsEnvDirty(true);
            }}
            keyPlaceholder="Variable"
            valuePlaceholder="Value"
            allowSecret
            allowDescription={false}
            readOnly={readOnlyEnv}
            secretValuesOnly={secretValuesOnly}
            headerRight={
              <Button
                variant={isEnvDirty ? "default" : "outline"}
                size="xs"
                disabled={savingEnv || !isEnvDirty}
                onClick={handleSaveEnv}
                className="h-24 px-8 text-eyebrow gap-4"
              >
                <Save className="size-11" />
                {savingEnv ? "Saving..." : isEnvDirty ? "Save Environment" : "Saved"}
              </Button>
            }
            hint="Secret values are marked with a lock and encrypted per-user with the Tester vault. Non-secret variables are shared."
          />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center border-b border-line px-16 py-32 text-center bg-canvas">
          <Variable className="size-28 text-secondary/40 mb-8" />
          <h4 className="text-body font-semibold text-primary">No Environment Selected</h4>
          <p className="mt-4 max-w-440 text-caption text-secondary">
            Select an environment from the dropdown above to manage its variables and encrypted
            secrets, or manage environments to create one.
          </p>
          {onOpenManageEnvironments && (
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenManageEnvironments}
              className="mt-12 h-28 text-caption gap-6"
            >
              <Plus className="size-12" />
              Create or Manage Environments
            </Button>
          )}
        </div>
      )}

      {/* Session / Script-created Variables Section */}
      {sessionVars && Object.keys(sessionVars).length > 0 && (
        <div className="shrink-0 w-full min-w-0 border-t border-line">
          <div className="flex items-center justify-between border-b border-line bg-subtle/25 px-16 py-6">
            <span className="text-[12px] font-semibold text-primary">
              Session / Script Variables ({Object.keys(sessionVars).length})
            </span>
            <span className="text-[11px] text-secondary">
              Created by pre/post-request scripts (active in memory)
            </span>
          </div>
          <KvTable
            rows={Object.entries(sessionVars).map(([key, value]) => ({
              key,
              value,
              enabled: true,
            }))}
            onChange={() => {}}
            readOnly
            hideHeader
            bare
          />
        </div>
      )}

      {/* Collection Variables Section (if in collection) */}
      {activeCollection && (
        <div className="shrink-0 w-full min-w-0 border-t border-line">
          <KvSection
            title={`Collection Variables (${activeCollection.summary.name})`}
            className="w-full"
            rows={colRows}
            onChange={(next) => {
              setColRows(next);
              setIsColDirty(true);
            }}
            keyPlaceholder="Variable"
            valuePlaceholder="Value"
            allowSecret={false}
            allowDescription={false}
            readOnly={
              !activeCollection.summary.can_manage && activeCollection.summary.access === "read"
            }
            headerRight={
              <Button
                variant={isColDirty ? "default" : "outline"}
                size="xs"
                disabled={savingCol || !isColDirty}
                onClick={handleSaveCol}
                className="h-24 px-8 text-eyebrow gap-4"
              >
                <Save className="size-11" />
                {savingCol ? "Saving..." : isColDirty ? "Save Collection" : "Saved"}
              </Button>
            }
            hint="Collection variables apply to every request in this collection. Environment variables with the same name take precedence."
          />
        </div>
      )}

      {/* Built-in Dynamic Variables */}
      <div className="border-t border-line bg-subtle/20 p-16">
        <h5 className="text-caption font-semibold text-primary">Built-in Dynamic Variables</h5>
        <div className="mt-8 grid grid-cols-2 md:grid-cols-4 gap-8 text-caption">
          <div>
            <code className="font-mono text-primary text-caption">{"{{$guid}}"}</code>
            <p className="text-caption text-secondary">Random v4 UUID</p>
          </div>
          <div>
            <code className="font-mono text-primary text-caption">{"{{$timestamp}}"}</code>
            <p className="text-caption text-secondary">Unix timestamp</p>
          </div>
          <div>
            <code className="font-mono text-primary text-caption">{"{{$isoTimestamp}}"}</code>
            <p className="text-caption text-secondary">ISO-8601 string</p>
          </div>
          <div>
            <code className="font-mono text-primary text-caption">{"{{$randomInt}}"}</code>
            <p className="text-caption text-secondary">Integer (0-1000)</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function Count({ n }: { n: number }) {
  return (
    <span className="inline-flex h-16 min-w-16 shrink-0 items-center justify-center rounded-full bg-subtle px-4 text-caption font-mono font-medium tabular-nums text-secondary leading-none">
      {n}
    </span>
  );
}

interface ContentTypeOption {
  value: string;
  label: string;
  group: "Raw" | "Structured" | "Binary" | "Others" | "None";
  bodyType: BodyType;
  monacoLang?: string;
}

const CONTENT_TYPES: ContentTypeOption[] = [
  { value: "none", label: "None", group: "None", bodyType: "none" },
  // Raw JSON & XML variants
  {
    value: "application/json",
    label: "application/json",
    group: "Raw",
    bodyType: "json",
    monacoLang: "json",
  },
  {
    value: "application/ld+json",
    label: "application/ld+json",
    group: "Raw",
    bodyType: "json",
    monacoLang: "json",
  },
  {
    value: "application/hal+json",
    label: "application/hal+json",
    group: "Raw",
    bodyType: "json",
    monacoLang: "json",
  },
  {
    value: "application/vnd.api+json",
    label: "application/vnd.api+json",
    group: "Raw",
    bodyType: "json",
    monacoLang: "json",
  },
  {
    value: "application/xml",
    label: "application/xml",
    group: "Raw",
    bodyType: "raw",
    monacoLang: "xml",
  },
  { value: "text/xml", label: "text/xml", group: "Raw", bodyType: "raw", monacoLang: "xml" },
  // Structured
  {
    value: "application/x-www-form-urlencoded",
    label: "application/x-www-form-urlencoded",
    group: "Structured",
    bodyType: "x-www-form-urlencoded",
  },
  {
    value: "multipart/form-data",
    label: "multipart/form-data",
    group: "Structured",
    bodyType: "form-data",
  },
  // Binary
  {
    value: "application/octet-stream",
    label: "application/octet-stream",
    group: "Binary",
    bodyType: "binary",
  },
  // Others
  { value: "text/html", label: "text/html", group: "Others", bodyType: "raw", monacoLang: "html" },
  {
    value: "text/plain",
    label: "text/plain",
    group: "Others",
    bodyType: "raw",
    monacoLang: "plaintext",
  },
];

function BodyEditor({
  data,
  method,
  onChange,
  onSend,
  onSave,
}: {
  data: RequestData;
  method: HttpMethod;
  onChange: (p: Partial<RequestData>) => void;
  onSend: () => void;
  onSave: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileInfo, setFileInfo] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);

  // Derive current Content-Type from headers or body_type
  const currentHeaderCT = useMemo(() => {
    return data.headers.find((h) => h.name.toLowerCase() === "content-type" && h.enabled)?.value;
  }, [data.headers]);

  const selectedContentType = useMemo(() => {
    if (data.body_type === "none") return "none";
    if (currentHeaderCT) {
      const match = CONTENT_TYPES.find(
        (ct) => ct.value.toLowerCase() === currentHeaderCT.toLowerCase().split(";")[0]?.trim(),
      );
      if (match) return match.value;
    }
    if (data.body_type === "json") return "application/json";
    if (data.body_type === "x-www-form-urlencoded") return "application/x-www-form-urlencoded";
    if (data.body_type === "form-data") return "multipart/form-data";
    if (data.body_type === "binary") return "application/octet-stream";
    return "text/plain";
  }, [data.body_type, currentHeaderCT]);

  const activeOption = useMemo(() => {
    return CONTENT_TYPES.find((ct) => ct.value === selectedContentType) ?? CONTENT_TYPES[1]!;
  }, [selectedContentType]);

  const formRows = useMemo(
    () =>
      data.body_type === "form-data" || data.body_type === "x-www-form-urlencoded"
        ? parseFormRows(data.body_content)
        : [],
    [data.body_type, data.body_content],
  );

  const setContentType = (opt: ContentTypeOption) => {
    let content = data.body_content;
    const wasForm = data.body_type === "form-data" || data.body_type === "x-www-form-urlencoded";
    const isForm = opt.bodyType === "form-data" || opt.bodyType === "x-www-form-urlencoded";
    if (wasForm !== isForm || opt.bodyType === "binary" || data.body_type === "binary") {
      content = isForm ? "[]" : "";
    }

    // Sync or update Content-Type header in headers list
    const nextHeaders = data.headers.slice();
    const existingIndex = nextHeaders.findIndex((h) => h.name.toLowerCase() === "content-type");

    if (opt.value === "none") {
      if (existingIndex >= 0) {
        nextHeaders.splice(existingIndex, 1);
      }
    } else {
      if (existingIndex >= 0) {
        nextHeaders[existingIndex] = {
          ...nextHeaders[existingIndex]!,
          value: opt.value,
          enabled: true,
        };
      } else {
        nextHeaders.push({
          name: "Content-Type",
          value: opt.value,
          enabled: true,
        });
      }
    }

    onChange({
      body_type: opt.bodyType,
      body_content: content,
      headers: nextHeaders,
    });
    setJsonError(null);
  };

  const handleOverride = () => {
    toast.info("Content-Type header synced with body configuration");
  };

  const beautify = () => {
    try {
      onChange({ body_content: JSON.stringify(JSON.parse(data.body_content || "null"), null, 2) });
      setJsonError(null);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Invalid JSON");
    }
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    const buffer = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < buffer.length; i += 0x8000) {
      binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
    }
    onChange({ body_content: btoa(binary) });
    setFileInfo(`${file.name} · ${formatBytes(file.size)}`);
  };

  // Group options for dropdown
  const rawGroup = CONTENT_TYPES.filter((c) => c.group === "Raw");
  const structuredGroup = CONTENT_TYPES.filter((c) => c.group === "Structured");
  const binaryGroup = CONTENT_TYPES.filter((c) => c.group === "Binary");
  const othersGroup = CONTENT_TYPES.filter((c) => c.group === "Others");

  return (
    <>
      <div className="flex shrink-0 items-center gap-10 border-b border-line bg-canvas px-10 py-6 text-caption">
        <span className="font-medium text-secondary text-[11.5px]">Content Type</span>

        <Select
          value={activeOption.value}
          onValueChange={(val) => {
            const match = CONTENT_TYPES.find((c) => c.value === val);
            if (match) setContentType(match);
          }}
        >
          <SelectTrigger className="h-26 w-auto min-w-[170px] border-line bg-canvas px-8 font-mono text-[11.5px] hover:bg-subtle/40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="w-230 font-sans text-caption">
            <SelectItem value="none" className="font-sans text-[12px]">
              None (no body)
            </SelectItem>
            <SelectSeparator />

            <SelectGroup>
              <SelectLabel className="text-eyebrow uppercase font-bold text-secondary px-8 py-4">
                Raw
              </SelectLabel>
              {rawGroup.map((c) => (
                <SelectItem key={c.value} value={c.value} className="font-mono text-[11.5px]">
                  {c.label}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectSeparator />

            <SelectGroup>
              <SelectLabel className="text-eyebrow uppercase font-bold text-secondary px-8 py-4">
                Structured
              </SelectLabel>
              {structuredGroup.map((c) => (
                <SelectItem key={c.value} value={c.value} className="font-mono text-[11.5px]">
                  {c.label}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectSeparator />

            <SelectGroup>
              <SelectLabel className="text-eyebrow uppercase font-bold text-secondary px-8 py-4">
                Binary
              </SelectLabel>
              {binaryGroup.map((c) => (
                <SelectItem key={c.value} value={c.value} className="font-mono text-[11.5px]">
                  {c.label}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectSeparator />

            <SelectGroup>
              <SelectLabel className="text-eyebrow uppercase font-bold text-secondary px-8 py-4">
                Others
              </SelectLabel>
              {othersGroup.map((c) => (
                <SelectItem key={c.value} value={c.value} className="font-mono text-[11.5px]">
                  {c.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Button
          variant="outline"
          size="xs"
          onClick={handleOverride}
          className="h-24 gap-4 px-8 text-[11.5px] text-secondary hover:text-primary transition-colors"
          title="Sync or override Content-Type header"
        >
          <RotateCw className="size-11" />
          Override
        </Button>

        {(method === "GET" || method === "HEAD") && data.body_type !== "none" && (
          <span className="text-caption text-secondary/80">
            Many servers ignore a body on {method}.
          </span>
        )}
        <div className="flex-1" />
        {jsonError && <span className="truncate text-caption text-[#B42318]">{jsonError}</span>}
        {(data.body_type === "json" || activeOption.monacoLang === "json") && (
          <Button
            variant="ghost"
            size="xs"
            onClick={beautify}
            className="h-24 gap-4 px-6 text-[11.5px]"
          >
            <Sparkles className="size-12" />
            Beautify
          </Button>
        )}
      </div>

      <div className="relative min-h-180 flex-auto overflow-hidden bg-canvas">
        {data.body_type === "none" && (
          <div className="p-16 text-body text-secondary">This request has no body.</div>
        )}
        {(data.body_type === "json" || data.body_type === "raw") && (
          <div className="absolute inset-0 min-h-180">
            <CodeEditor
              value={data.body_content ?? ""}
              language={
                activeOption.monacoLang || (data.body_type === "json" ? "json" : "plaintext")
              }
              onChange={(body_content) => onChange({ body_content })}
              ariaLabel="Request body"
              variables
              onSend={onSend}
              onSave={onSave}
            />
          </div>
        )}
        {(data.body_type === "form-data" || data.body_type === "x-www-form-urlencoded") && (
          <div className="absolute inset-0 overflow-auto">
            <KvSection
              title={data.body_type === "form-data" ? "Multipart Form Data" : "Form URL Encoded"}
              className="w-full"
              rows={formRows}
              onChange={(rows) => onChange({ body_content: serializeFormRows(rows) })}
              keyPlaceholder="Field"
              valuePlaceholder="Value"
              descriptionPlaceholder="Description"
              allowDescription
            />
          </div>
        )}
        {data.body_type === "binary" && (
          <div className="flex flex-col items-start gap-8 p-12">
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={(e) => void pickFile(e.target.files?.[0])}
            />
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
              <FileUp className="size-13" />
              Choose file
            </Button>
            <span className="text-caption text-secondary">
              {fileInfo ??
                (data.body_content
                  ? `${formatBytes(Math.floor((data.body_content.length * 3) / 4))} attached`
                  : "No file selected. Up to 8 MB is sent as application/octet-stream.")}
            </span>
          </div>
        )}
      </div>
    </>
  );
}

const AUTH_TYPES: { value: AuthType; label: string }[] = [
  { value: "inherit", label: "Inherit from collection" },
  { value: "none", label: "No auth" },
  { value: "bearer", label: "Bearer token" },
  { value: "basic", label: "Basic auth" },
  { value: "api_key", label: "API key" },
];

export function AuthEditor({
  auth,
  onChange,
  inCollection,
  allowInherit = true,
  readOnly = false,
}: {
  auth: AuthConfig;
  onChange: (auth: AuthConfig) => void;
  inCollection: boolean;
  allowInherit?: boolean;
  readOnly?: boolean;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const set = (p: Partial<AuthConfig>) => onChange({ ...auth, ...p });
  const types = allowInherit ? AUTH_TYPES : AUTH_TYPES.filter((t) => t.value !== "inherit");
  return (
    <div className="flex max-w-520 flex-col gap-12">
      <div className="flex flex-col gap-4">
        <Label>Type</Label>
        <Select value={auth.type} onValueChange={(v) => set({ type: v as AuthType })}>
          <SelectTrigger className="h-30 w-240 text-caption" disabled={readOnly}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {types.map((t) => (
              <SelectItem key={t.value} value={t.value} className="text-caption">
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {auth.type === "inherit" && (
        <p className="text-caption text-secondary">
          {inCollection
            ? "Uses the auth configured on this request's collection."
            : "Not saved in a collection yet, so no auth is sent."}
        </p>
      )}
      {auth.type === "bearer" && (
        <Field label="Token">
          <VariableInput
            value={auth.token ?? ""}
            readOnly={readOnly}
            onChange={(e) => set({ token: e.target.value })}
            placeholder="{{token}}"
            className={authField}
            autoComplete="off"
          />
        </Field>
      )}
      {auth.type === "basic" && (
        <>
          <Field label="Username">
            <VariableInput
              value={auth.username ?? ""}
              readOnly={readOnly}
              onChange={(e) => set({ username: e.target.value })}
              className={authField}
              autoComplete="off"
            />
          </Field>
          <Field label="Password">
            <div className="relative flex items-center">
              <Input
                type={showPassword ? "text" : "password"}
                value={auth.password ?? ""}
                readOnly={readOnly}
                onChange={(e) => set({ password: e.target.value })}
                className="font-mono text-caption pr-32"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-8 text-secondary hover:text-primary transition-colors cursor-pointer"
                title={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff className="size-13" /> : <Eye className="size-13" />}
              </button>
            </div>
          </Field>
        </>
      )}
      {auth.type === "api_key" && (
        <>
          <Field label="Key">
            <VariableInput
              value={auth.key ?? ""}
              readOnly={readOnly}
              onChange={(e) => set({ key: e.target.value })}
              placeholder="X-API-Key"
              className={authField}
            />
          </Field>
          <Field label="Value">
            <VariableInput
              value={auth.value ?? ""}
              readOnly={readOnly}
              onChange={(e) => set({ value: e.target.value })}
              placeholder="{{apiKey}}"
              className={authField}
              autoComplete="off"
            />
          </Field>
          <Field label="Add to">
            <Select
              value={auth.add_to ?? "header"}
              onValueChange={(v) => set({ add_to: v as "header" | "query" })}
            >
              <SelectTrigger className="h-30 w-160 text-caption" disabled={readOnly}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="header" className="text-caption">
                  Header
                </SelectItem>
                <SelectItem value="query" className="text-caption">
                  Query param
                </SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function SettingsEditor({
  data,
  onChange,
  tunnelOptions,
}: {
  data: RequestData;
  onChange: (p: Partial<RequestData>) => void;
  tunnelOptions: TunnelOption[];
}) {
  const route = data.tunnel_target_id
    ? `target:${data.tunnel_target_id}`
    : data.tunnel_id
      ? `tunnel:${data.tunnel_id}`
      : "direct";
  const groups = useMemo(() => {
    const map = new Map<string, TunnelOption[]>();
    for (const o of tunnelOptions) map.set(o.group, [...(map.get(o.group) ?? []), o]);
    return [...map.entries()];
  }, [tunnelOptions]);

  const setRoute = (value: string) => {
    if (value.startsWith("target:"))
      onChange({ tunnel_target_id: value.slice(7), tunnel_id: null });
    else if (value.startsWith("tunnel:"))
      onChange({ tunnel_id: value.slice(7), tunnel_target_id: null });
    else onChange({ tunnel_id: null, tunnel_target_id: null });
  };

  return (
    <div className="flex max-w-560 flex-col gap-14">
      <Field label="Timeout (seconds)">
        <Input
          type="number"
          min={1}
          max={120}
          value={data.timeout_seconds}
          onChange={(e) =>
            onChange({ timeout_seconds: Math.min(120, Math.max(1, Number(e.target.value) || 30)) })
          }
          className="w-120 text-caption"
        />
      </Field>
      <Toggle
        label="Follow redirects"
        hint="Up to 10 hops. Credentials are dropped when a redirect leaves the origin."
        checked={data.follow_redirects}
        onChange={(follow_redirects) => onChange({ follow_redirects })}
      />
      <Toggle
        label="Verify TLS certificates"
        hint="Turn off only for self-signed endpoints on networks you trust."
        checked={data.tls_verify}
        onChange={(tls_verify) => onChange({ tls_verify })}
      />
      <Field label="Network route">
        <Select value={route} onValueChange={setRoute}>
          <SelectTrigger className="h-30 w-360 text-caption">
            <SelectValue placeholder="Direct" />
          </SelectTrigger>
          <SelectContent className="w-360">
            <SelectItem value="direct" className="text-caption">
              Direct (server egress)
            </SelectItem>
            {groups.map(([group, options]) => (
              <SelectGroup key={group}>
                <SelectSeparator />
                <SelectLabel>{group}</SelectLabel>
                {options.map((o) => (
                  <SelectItem key={o.value} value={o.value} className="text-caption">
                    {o.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        <span className="text-caption text-secondary">
          Route through an SSH tunnel target to reach private services. A target pins the URL to its
          origin.
        </span>
      </Field>
      {sendingHint}
    </div>
  );
}

const sendingHint = (
  <p className="text-caption text-secondary">
    Requests are sent by the Tester server, not your browser, so CORS doesn't apply and private
    networks follow the platform egress policy.
  </p>
);

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-10">
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} className="mt-2" />
      <div className="flex flex-col">
        <span className="text-label text-primary">{label}</span>
        <span className="text-caption text-secondary">{hint}</span>
      </div>
    </div>
  );
}
