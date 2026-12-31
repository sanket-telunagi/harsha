import {
  UiSdkTabs as Tabs,
  UiSdkTabsPanel as TabsContent,
  UiSdkTabsIndicator as TabsIndicator,
  UiSdkTabsList as TabsList,
  UiSdkTabsTab as TabsTab,
} from "@/components/ui-sdk/tabs";
import {
  Check,
  ChevronDown,
  Code2,
  Copy,
  Edit2,
  Eye,
  EyeOff,
  FileCheck2,
  FileUp,
  FileWarning,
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
  UploadCloud,
  Variable,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { toast } from "@/components/ui/toast";
import {
  UiSdkAutocomplete,
  UiSdkAutocompleteClear,
  UiSdkAutocompleteContent,
  UiSdkAutocompleteEmpty,
  UiSdkAutocompleteGroup,
  UiSdkAutocompleteGroupLabel,
  UiSdkAutocompleteInput,
  UiSdkAutocompleteItem,
  UiSdkAutocompleteItemText,
  UiSdkAutocompleteList,
  UiSdkAutocompleteSeparator,
  UiSdkAutocompleteTrigger,
} from "@/components/ui-sdk/autocomplete";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
  UiSdkMenuSeparator,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectGroup,
  UiSdkSelectGroupLabel,
  UiSdkSelectItem,
  UiSdkSelectSeparator,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import {
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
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
  RouteConfig,
} from "../api";
import { HTTP_METHODS } from "../api";
import {
  BODY_TYPES,
  type DraftTab,
  type EndpointSuggestions,
  formatBytes,
  formatDuration,
  formatJsonWithTemplates,
  loadToolbarRoutingVisibility,
  looksLikeCurl,
  METHOD_COLORS,
  mergeParams,
  parseBinaryMeta,
  parseCurl,
  parseFormRows,
  parseQuery,
  prettyFormatMarkup,
  relativeTime,
  resolveEffectiveRoute,
  routeConfigToValue,
  STATUS_TEXT,
  serializeBinaryMeta,
  serializeFormRows,
  statusVariant,
  subscribeToolbarRoutingVisibility,
  toSnippet,
  urlWithParams,
  valueToRequestRoutePatch,
} from "../model";
import { CodeEditor, type CodeEditorProps } from "./code-editor";
import { KvSection } from "./kv-section";
import { type KvRow, KvTable } from "./kv-table";
import {
  PANEL_ACCESSORY_TAB_CLASS,
  PANEL_SCRIPT_TAB_CLASS,
  PANEL_TAB_BAR_CLASS,
  PANEL_TAB_CLASS,
  SECTION_BAR_CLASS,
  SUBTOOLBAR_CLASS,
  TAB_INDICATOR_CLASS,
  TABLE_CELL_CLASS,
  TABLE_ROW_CLASS,
} from "./panel-chrome";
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
  endpointSuggestions?: EndpointSuggestions;
  onDeleteRecentUrl?: (url: string) => void;
  onClearHistory?: () => void;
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
  /** When mounted externally full-width above split panes, omit the inline top bar. */
  hideSendBar?: boolean;
}

export function shortRouteLabel(value: string, tunnelOptions: TunnelOption[]): string {
  if (value === "direct") return "No proxy";
  const opt = tunnelOptions.find((o) => o.value === value);
  if (!opt) return value;
  if (value.startsWith("tunnel:")) {
    return opt.label.split(" · ")[0]?.split(" (")[0] ?? opt.label;
  }
  return opt.label.split(" (")[0]?.split(" · ")[0] ?? opt.label;
}

export interface RequestSendBarProps {
  tab: DraftTab;
  sending: boolean;
  canSave: boolean;
  missingVariables: string[];
  tunnelOptions: TunnelOption[];
  activeCollection?: CollectionDetail | null;
  endpointSuggestions?: EndpointSuggestions;
  onDeleteRecentUrl?: (url: string) => void;
  onClearHistory?: () => void;
  onOpenTunnelWizard?: () => void;
  onChange: (key: string, patch: Partial<DraftTab>) => void;
  onSend: () => void;
  onCancel: () => void;
  onSave: () => void;
  onShowCode: () => void;
}

export const RequestSendBar = memo(function RequestSendBar({
  tab,
  sending,
  canSave,
  missingVariables,
  tunnelOptions,
  activeCollection,
  endpointSuggestions,
  onDeleteRecentUrl,
  onClearHistory,
  onOpenTunnelWizard,
  onChange,
  onSend,
  onCancel,
  onSave,
  onShowCode,
}: RequestSendBarProps) {
  const [acOpen, setAcOpen] = useState(false);
  const [filterActive, setFilterActive] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [urlBarEl, setUrlBarEl] = useState<HTMLDivElement | null>(null);
  const routingVisibility = useSyncExternalStore(
    subscribeToolbarRoutingVisibility,
    loadToolbarRoutingVisibility,
    () => "active" as const,
  );

  const { key, data } = tab;
  const patch = useCallback((p: Partial<DraftTab>) => onChange(key, p), [key, onChange]);
  const patchData = useCallback(
    (p: Partial<RequestData>) => onChange(key, { data: { ...data, ...p } }),
    [key, data, onChange],
  );

  const resolvedRoute = useMemo(
    () => resolveEffectiveRoute(data, activeCollection?.content),
    [data, activeCollection],
  );
  const collectionRouteValue = useMemo(
    () => routeConfigToValue(activeCollection?.content.route),
    [activeCollection],
  );
  const hasCollection = Boolean(activeCollection);
  const routeSelectValue =
    resolvedRoute.selected === "inherit" && !hasCollection ? "direct" : resolvedRoute.selected;

  const setRoute = useCallback(
    (value: string) => {
      if (value === "__add_tunnel__") {
        onOpenTunnelWizard?.();
        return;
      }
      patchData(valueToRequestRoutePatch(value));
    },
    [patchData, onOpenTunnelWizard],
  );

  const activeRouteLabel = useMemo(() => {
    const base = shortRouteLabel(resolvedRoute.value, tunnelOptions);
    if (resolvedRoute.mode === "direct") return "No proxy";
    return resolvedRoute.inherited && hasCollection ? `${base} (col)` : base;
  }, [resolvedRoute, tunnelOptions, hasCollection]);

  const showRouteInToolbar =
    routingVisibility === "always" ||
    (routingVisibility === "active" && resolvedRoute.mode !== "direct");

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

  const onCopyCurl = useCallback(() => {
    const curl = toSnippet(tab, "curl");
    navigator.clipboard.writeText(curl);
    setCopiedCurl(true);
    toast.success("cURL command copied to clipboard");
    setTimeout(() => setCopiedCurl(false), 2000);
  }, [tab]);

  const suggestions = endpointSuggestions ?? { recent: [], saved: [] };
  const hasRecentSuggestions = suggestions.recent.length > 0;
  const hasSavedSuggestions = suggestions.saved.length > 0;
  const hasSuggestions = hasRecentSuggestions || hasSavedSuggestions;

  return (
    <div className="w-full shrink-0 bg-canvas">
      {/* Unified Single-Line Request Send & URL Bar */}
      <div className="@container/toolbar relative z-10 flex w-full min-w-0 shrink-0 flex-nowrap items-center gap-6 bg-canvas px-10 py-6">
        {/* Method + URL + Quick Inline Utilities */}
        <div
          ref={setUrlBarEl}
          className="relative z-10 flex h-36 min-w-0 flex-1 items-center rounded-md border border-line bg-field transition-colors focus-within:border-line-focus"
        >
          <UiSdkSelect value={tab.method} onValueChange={(m) => patch({ method: m as HttpMethod })}>
            <UiSdkSelectTrigger
              variant="flush"
              aria-label="HTTP Method"
              className={cn(
                "h-full w-auto min-w-[74px] shrink-0 gap-4 rounded-l-[5px] border-r border-line px-10 font-mono text-[12px] font-semibold leading-none hover:bg-subtle/60",
                METHOD_COLORS[tab.method],
              )}
            >
              <UiSdkSelectValue className="flex-none font-mono leading-none">
                {tab.method}
              </UiSdkSelectValue>
            </UiSdkSelectTrigger>
            <UiSdkSelectContent align="start" side="bottom" sideOffset={6} className="w-130">
              {HTTP_METHODS.map((m) => (
                <UiSdkSelectItem
                  key={m}
                  value={m}
                  className={cn("font-mono text-[12px] font-semibold", METHOD_COLORS[m])}
                >
                  {m}
                </UiSdkSelectItem>
              ))}
            </UiSdkSelectContent>
          </UiSdkSelect>

          <UiSdkAutocomplete
            value={tab.url}
            open={acOpen}
            openOnFocus={hasSuggestions}
            filter={filterActive ? "contains" : false}
            onOpenChange={(nextOpen, details) => {
              if (nextOpen && !hasSuggestions && details.reason === "trigger-focus") {
                return details.cancel();
              }
              setAcOpen(nextOpen);
              if (!nextOpen) {
                setFilterActive(false);
              }
            }}
            onValueChange={(nextUrl, details) => {
              if (details.reason === "input-change" || details.reason === "clear-press") {
                setFilterActive(true);
              } else if (details.reason === "item-press") {
                setFilterActive(false);
              }
              setUrl(nextUrl);
            }}
            onSubmit={(_, { event }) => {
              if (event instanceof KeyboardEvent && (event.ctrlKey || event.metaKey)) return;
              event?.preventDefault();
              onSend();
            }}
          >
            <div className="relative flex h-full min-w-0 flex-1 items-center">
              <UiSdkAutocompleteInput
                render={
                  <VariableInput
                    wrapperClassName="min-w-0 flex-1 h-full"
                    value={tab.url}
                    suppressHover={acOpen}
                    onPaste={pasteUrl}
                    placeholder="https://echo.hoppscotch.io/"
                    className="h-full w-full min-w-0 border-0 bg-transparent px-10 pr-4 font-sans text-[14px] leading-none text-primary outline-none placeholder:text-placeholder"
                    spellCheck={false}
                    autoComplete="off"
                    aria-label="Request URL"
                  />
                }
              />
              <div className="flex h-full shrink-0 items-center gap-2 pr-4">
                <UiSdkAutocompleteClear
                  aria-label="Clear URL"
                  className="inline-flex size-22 items-center justify-center rounded text-secondary hover:bg-subtle hover:text-primary"
                >
                  <X className="size-12" />
                </UiSdkAutocompleteClear>
                <UiSdkAutocompleteTrigger
                  aria-label={hasSuggestions ? "Recent & saved endpoints" : "No recent endpoints"}
                  className="inline-flex size-22 items-center justify-center rounded text-secondary hover:bg-subtle hover:text-primary"
                >
                  <ChevronDown
                    className={cn(
                      "size-13 transition-transform duration-150",
                      acOpen && "rotate-180",
                    )}
                  />
                </UiSdkAutocompleteTrigger>
              </div>
            </div>

            <UiSdkAutocompleteContent
              anchor={urlBarEl}
              align="start"
              side="bottom"
              sideOffset={6}
              className="w-[max(var(--anchor-width,320px),320px)] max-w-[min(calc(100vw-24px),640px)]"
            >
              <div className="flex min-w-0 items-center justify-between gap-8 border-b border-line px-10 py-6 text-[11px] font-semibold uppercase tracking-wider text-secondary">
                <span className="flex min-w-0 items-center gap-6 truncate">
                  <History className="size-12 shrink-0 text-secondary" />
                  <span className="truncate">
                    {hasRecentSuggestions
                      ? "Recent Endpoints"
                      : hasSavedSuggestions
                        ? "Saved Endpoints"
                        : "Endpoints"}
                  </span>
                </span>
                <div className="flex shrink-0 items-center gap-8">
                  <span className="hidden text-[11px] font-normal lowercase text-secondary/70 sm:inline">
                    ↑↓ navigate · ↵ select
                  </span>
                  {hasRecentSuggestions && onClearHistory && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setAcOpen(false);
                        onClearHistory();
                      }}
                      className="inline-flex items-center gap-4 rounded px-6 py-2 text-[11px] font-medium normal-case tracking-normal text-secondary transition-colors hover:bg-subtle hover:text-[#B42318]"
                    >
                      <Trash2 className="size-11" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>
              </div>
              <UiSdkAutocompleteEmpty>
                {hasSuggestions
                  ? "No matching endpoints."
                  : "No recent endpoints yet. Requests you send appear here."}
              </UiSdkAutocompleteEmpty>
              <UiSdkAutocompleteList>
                {hasRecentSuggestions && (
                  <UiSdkAutocompleteGroup>
                    <UiSdkAutocompleteGroupLabel>
                      <span>Recent Calls</span>
                      <span className="font-mono text-[11px] font-normal text-secondary/70">
                        {suggestions.recent.length}
                      </span>
                    </UiSdkAutocompleteGroupLabel>
                    {suggestions.recent.map((item) => (
                      <div
                        key={item.id}
                        className="group/row flex min-w-0 items-center gap-4 rounded-lg has-[[data-slot=autocomplete-item][hidden]]:hidden"
                      >
                        <UiSdkAutocompleteItem
                          value={item.id}
                          label={item.url}
                          keywords={[item.method, item.status ? String(item.status) : ""]}
                          className="min-w-0 flex-1"
                        >
                          <span
                            className={cn(
                              "w-42 shrink-0 font-mono text-[11px] font-semibold",
                              METHOD_COLORS[item.method],
                            )}
                          >
                            {item.method === "DELETE"
                              ? "DEL"
                              : item.method === "OPTIONS"
                                ? "OPT"
                                : item.method}
                          </span>
                          <div className="flex min-w-0 flex-1 flex-col gap-1 overflow-hidden">
                            <UiSdkAutocompleteItemText className="block w-full truncate font-mono text-[12px] leading-snug text-primary" />
                            <span className="flex min-w-0 items-center gap-6 truncate text-[11px] text-secondary">
                              {item.status ? (
                                <span
                                  className={cn(
                                    "font-mono font-semibold",
                                    STATUS_TEXT[statusVariant(item.status)],
                                  )}
                                >
                                  {item.status}
                                </span>
                              ) : item.errorCode ? (
                                <span className="font-mono font-semibold text-[#B42318]">
                                  {item.errorCode}
                                </span>
                              ) : null}
                              {item.durationMs !== undefined && (
                                <span className="tabular-nums">
                                  {formatDuration(item.durationMs)}
                                </span>
                              )}
                              {item.createdAt !== undefined && (
                                <span>{relativeTime(item.createdAt)}</span>
                              )}
                            </span>
                          </div>
                        </UiSdkAutocompleteItem>
                        {onDeleteRecentUrl && (
                          <button
                            type="button"
                            tabIndex={-1}
                            aria-label={`Remove ${item.url} from recent calls`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => onDeleteRecentUrl(item.url)}
                            className="mr-4 flex size-24 shrink-0 items-center justify-center rounded-md text-secondary opacity-0 transition-[color,background-color,opacity] hover:bg-subtle hover:text-line-error group-hover/row:opacity-100 focus-visible:opacity-100"
                          >
                            <Trash2 className="size-12" />
                          </button>
                        )}
                      </div>
                    ))}
                  </UiSdkAutocompleteGroup>
                )}
                {hasRecentSuggestions && hasSavedSuggestions && <UiSdkAutocompleteSeparator />}
                {hasSavedSuggestions && (
                  <UiSdkAutocompleteGroup>
                    <UiSdkAutocompleteGroupLabel>
                      <span>Saved in Collections</span>
                      <span className="font-mono text-[11px] font-normal text-secondary/70">
                        {suggestions.saved.length}
                      </span>
                    </UiSdkAutocompleteGroupLabel>
                    {suggestions.saved.map((item) => (
                      <UiSdkAutocompleteItem
                        key={item.id}
                        value={item.id}
                        label={item.url}
                        keywords={[item.method, item.requestName ?? "", item.collectionName ?? ""]}
                      >
                        <span
                          className={cn(
                            "w-42 shrink-0 font-mono text-[11px] font-semibold",
                            METHOD_COLORS[item.method],
                          )}
                        >
                          {item.method === "DELETE"
                            ? "DEL"
                            : item.method === "OPTIONS"
                              ? "OPT"
                              : item.method}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-1 overflow-hidden">
                          <UiSdkAutocompleteItemText className="block w-full truncate font-mono text-[12px] leading-snug text-primary" />
                          {(item.collectionName || item.requestName) && (
                            <span className="truncate text-[11px] text-secondary">
                              {[item.collectionName, item.requestName].filter(Boolean).join(" · ")}
                            </span>
                          )}
                        </div>
                      </UiSdkAutocompleteItem>
                    ))}
                  </UiSdkAutocompleteGroup>
                )}
              </UiSdkAutocompleteList>
            </UiSdkAutocompleteContent>
          </UiSdkAutocomplete>

          <div className="flex h-full shrink-0 items-center border-l border-line px-4">
            <UiSdkTooltip delay={380}>
              <UiSdkTooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={onShowCode}
                    aria-label="Generate Code Snippet"
                    className="size-26 rounded-md text-secondary hover:text-primary"
                  >
                    <Code2 className="size-14" />
                  </Button>
                }
              />
              <UiSdkTooltipContent side="bottom">Generate Code</UiSdkTooltipContent>
            </UiSdkTooltip>
          </div>
        </div>

        {/* Route selector + Save + Send strip (always single-line; collapses labels to icons on narrow viewports) */}
        <div className="flex shrink-0 items-center gap-6">
          {/* Proxy / Tunnel Selector (configurable in Settings: Active / Always / Hidden) */}
          {showRouteInToolbar && (
            <div className="flex h-36 min-w-0 max-w-180 items-center rounded-md border border-line bg-canvas transition-colors">
              <UiSdkSelect value={routeSelectValue} onValueChange={setRoute}>
                <UiSdkSelectTrigger
                  variant="flush"
                  aria-label="Proxy or tunnel routing"
                  className={cn(
                    "h-full w-auto max-w-180 gap-5 rounded-md px-10 text-[12px] font-medium leading-none hover:bg-subtle/60",
                    resolvedRoute.mode === "direct"
                      ? "text-secondary"
                      : "font-semibold text-primary",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-5 truncate">
                    {resolvedRoute.mode === "direct" ? (
                      <Globe className="size-14 shrink-0 text-secondary" />
                    ) : resolvedRoute.mode === "tunnel" ? (
                      <Shield className="size-14 shrink-0 text-[#3730a3] dark:text-[#818cf8]" />
                    ) : (
                      <Target className="size-14 shrink-0 text-[#047857] dark:text-[#34d399]" />
                    )}
                    <span className="hidden truncate leading-none @[760px]/toolbar:inline">
                      {activeRouteLabel}
                    </span>
                  </span>
                </UiSdkSelectTrigger>
                <UiSdkSelectContent align="end" side="bottom" sideOffset={6} className="w-280">
                  {hasCollection && (
                    <UiSdkSelectItem
                      value="inherit"
                      label="Inherit from collection"
                      className="text-caption"
                    >
                      <div className="flex items-center gap-8 py-2">
                        <Globe className="size-14 shrink-0 text-action" />
                        <div className="flex flex-col text-left">
                          <span className="font-medium text-primary">Inherit from collection</span>
                          <span className="text-[11px] text-secondary">
                            Currently: {shortRouteLabel(collectionRouteValue, tunnelOptions)}
                          </span>
                        </div>
                      </div>
                    </UiSdkSelectItem>
                  )}
                  <UiSdkSelectItem
                    value="direct"
                    label="No proxy (Direct)"
                    className="text-caption"
                  >
                    <div className="flex items-center gap-8 py-2">
                      <Globe className="size-14 shrink-0 text-secondary" />
                      <div className="flex flex-col text-left">
                        <span className="font-medium text-primary">No proxy (Direct)</span>
                        <span className="text-[11px] text-secondary">
                          Direct egress from server (no tunnel or proxy)
                        </span>
                      </div>
                    </div>
                  </UiSdkSelectItem>

                  {groups.length > 0 ? (
                    groups.map(([group, options]) => (
                      <UiSdkSelectGroup key={group}>
                        <UiSdkSelectSeparator />
                        <UiSdkSelectGroupLabel>{group}</UiSdkSelectGroupLabel>
                        {options.map((o) => (
                          <UiSdkSelectItem
                            key={o.value}
                            value={o.value}
                            label={o.label}
                            className="text-caption"
                          >
                            <div className="flex min-w-0 items-center gap-8 py-1">
                              {o.value.startsWith("tunnel:") ? (
                                <Shield className="size-14 shrink-0 text-[#3730a3] dark:text-[#818cf8]" />
                              ) : (
                                <Target className="size-14 shrink-0 text-[#047857] dark:text-[#34d399]" />
                              )}
                              <span className="truncate font-sans font-medium text-primary">
                                {o.label}
                              </span>
                            </div>
                          </UiSdkSelectItem>
                        ))}
                      </UiSdkSelectGroup>
                    ))
                  ) : (
                    <>
                      <UiSdkSelectSeparator />
                      <div className="px-10 py-6 text-[11px] text-secondary/80">
                        No SSH tunnels or proxies configured yet.
                      </div>
                    </>
                  )}

                  {onOpenTunnelWizard && (
                    <>
                      <UiSdkSelectSeparator />
                      <UiSdkSelectItem
                        value="__add_tunnel__"
                        label="Configure Tunnels & Proxies..."
                        className="cursor-pointer text-caption font-medium text-secondary hover:text-primary"
                      >
                        <div className="flex items-center gap-8 py-1">
                          <Plus className="size-13 text-secondary" />
                          <span>Configure Tunnels & Proxies...</span>
                        </div>
                      </UiSdkSelectItem>
                    </>
                  )}
                </UiSdkSelectContent>
              </UiSdkSelect>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-4">
            {canSave && tab.dirty && (
              <UiSdkTooltip delay={280}>
                <UiSdkTooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={onSave}
                      aria-label="Save unsaved changes"
                      className="relative inline-flex h-36 w-34 shrink-0 cursor-pointer items-center justify-center rounded-md border border-line bg-canvas text-primary transition-colors hover:bg-subtle/70 active:bg-subtle"
                    >
                      <Save className="size-14 text-secondary" />
                      <span
                        aria-hidden="true"
                        className="absolute right-6 top-6 size-5 rounded-full bg-amber-500"
                      />
                    </button>
                  }
                />
                <UiSdkTooltipContent side="bottom">Save changes (Ctrl+S)</UiSdkTooltipContent>
              </UiSdkTooltip>
            )}

            {sending ? (
              <Button
                type="button"
                variant="secondary"
                onClick={onCancel}
                aria-label="Cancel request"
                className="h-36 shrink-0 gap-6 rounded-md px-12 text-[12px] font-medium leading-none @[760px]/toolbar:min-w-88"
              >
                <Square className="size-12 fill-current" />
                <span className="hidden leading-none @[760px]/toolbar:inline">Cancel</span>
              </Button>
            ) : (
              <UiSdkMenu>
                <div className="bg-action inline-flex h-36 shrink-0 items-center overflow-hidden rounded-md text-on-action">
                  <button
                    type="button"
                    aria-label="Send request"
                    onClick={() => {
                      setAcOpen(false);
                      onSend();
                    }}
                    disabled={!tab.url.trim()}
                    className="inline-flex h-full cursor-pointer items-center justify-center gap-6 rounded-none px-12 text-[12px] font-semibold leading-none text-on-action transition-colors hover:bg-black/10 active:bg-black/20 disabled:cursor-not-allowed disabled:opacity-50 @[760px]/toolbar:min-w-64"
                  >
                    <Send className="size-14 @[760px]/toolbar:hidden" />
                    <span className="hidden leading-none @[760px]/toolbar:inline">Send</span>
                  </button>
                  <UiSdkMenuTrigger
                    aria-label="Send and save options"
                    className="inline-flex h-full w-24 shrink-0 items-center justify-center border-l border-on-action/25 text-on-action transition-colors hover:bg-black/10 hover:text-on-action active:bg-black/20 data-[popup-open]:bg-black/15"
                  >
                    <ChevronDown className="size-13" />
                  </UiSdkMenuTrigger>
                </div>
                <UiSdkMenuContent align="end" sideOffset={6} className="w-192">
                  <UiSdkMenuItem
                    onSelect={() => {
                      setAcOpen(false);
                      onSend();
                    }}
                    disabled={!tab.url.trim()}
                  >
                    <Send className="size-14 text-secondary" />
                    <span>Send Request</span>
                    <span className="ml-auto text-eyebrow text-secondary">Ctrl+↵</span>
                  </UiSdkMenuItem>
                  <UiSdkMenuItem onSelect={onSave} disabled={!canSave}>
                    <Save className="size-14 text-secondary" />
                    <span>Save</span>
                    <span className="ml-auto text-eyebrow text-secondary">Ctrl+S</span>
                  </UiSdkMenuItem>
                  <UiSdkMenuItem onSelect={onSave} disabled={!canSave}>
                    <FileUp className="size-14 text-secondary" />
                    <span>Save As...</span>
                  </UiSdkMenuItem>
                  <UiSdkMenuSeparator />
                  <UiSdkMenuItem onSelect={onShowCode}>
                    <Code2 className="size-14 text-secondary" />
                    <span>Generate Code</span>
                  </UiSdkMenuItem>
                  <UiSdkMenuItem onSelect={onCopyCurl}>
                    {copiedCurl ? (
                      <Check className="size-14 text-primary" />
                    ) : (
                      <Code2 className="size-14 text-secondary" />
                    )}
                    <span>{copiedCurl ? "Copied cURL!" : "Copy as cURL"}</span>
                  </UiSdkMenuItem>
                </UiSdkMenuContent>
              </UiSdkMenu>
            )}
          </div>
        </div>
      </div>

      {missingVariables.length > 0 && (
        <div className="border-b border-line bg-[#f59e0b]/8 px-10 py-4 text-caption text-[#92400e] dark:text-[#fbbf24]">
          Unresolved variables:{" "}
          <span className="font-mono">{missingVariables.map((v) => `{{${v}}}`).join(", ")}</span> —
          pick an environment or define them on the collection.
        </div>
      )}
    </div>
  );
});

export const RequestEditor = memo(function RequestEditor({
  tab,
  sending,
  canSave,
  missingVariables,
  tunnelOptions,
  endpointSuggestions,
  onDeleteRecentUrl,
  onClearHistory,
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
  hideSendBar = false,
}: RequestEditorProps) {
  const [section, setSection] = useState<EditorTab>("params");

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

  const groups = useMemo(() => {
    const map = new Map<string, TunnelOption[]>();
    for (const o of tunnelOptions) map.set(o.group, [...(map.get(o.group) ?? []), o]);
    return [...map.entries()];
  }, [tunnelOptions]);

  const setParams = (rows: KvRow[]) => {
    const params = rows.map((r) => ({
      key: r.key,
      value: r.value,
      enabled: r.enabled,
      description: r.description ?? null,
    }));
    patch({ url: urlWithParams(tab.url, params), data: { ...data, params } });
  };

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

  const headerRows = useMemo<KvRow[]>(
    () => data.headers.map((h) => ({ key: h.name, value: h.value, enabled: h.enabled })),
    [data.headers],
  );
  const paramRows = data.params as KvRow[];

  const enabledHeaders = data.headers.filter((h) => h.enabled && h.name).length;
  const enabledParams = parseQuery(tab.url).length;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-canvas">
      {!hideSendBar && (
        <RequestSendBar
          tab={tab}
          sending={sending}
          canSave={canSave}
          missingVariables={missingVariables}
          tunnelOptions={tunnelOptions}
          activeCollection={activeCollection}
          endpointSuggestions={endpointSuggestions}
          onDeleteRecentUrl={onDeleteRecentUrl}
          onClearHistory={onClearHistory}
          onOpenTunnelWizard={onOpenTunnelWizard}
          onChange={onChange}
          onSend={onSend}
          onCancel={onCancel}
          onSave={onSave}
          onShowCode={onShowCode}
        />
      )}

      <Tabs
        value={section}
        onValueChange={(v) => setSection(v as EditorTab)}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <div className={cn(PANEL_TAB_BAR_CLASS, "relative z-20 overflow-visible")}>
          <TabsList className="relative flex h-full w-full min-w-0 flex-nowrap whitespace-nowrap items-center gap-12 overflow-x-auto no-scrollbar">
            <TabsTab value="params" className={PANEL_TAB_CLASS}>
              Parameters {enabledParams > 0 && <Count n={enabledParams} />}
            </TabsTab>
            <TabsTab value="body" className={PANEL_TAB_CLASS}>
              Body {data.body_type !== "none" && <span className="size-8 rounded-full bg-action" />}
            </TabsTab>
            <TabsTab value="headers" className={PANEL_TAB_CLASS}>
              Headers {enabledHeaders > 0 && <Count n={enabledHeaders} />}
            </TabsTab>
            <TabsTab value="auth" className={PANEL_TAB_CLASS}>
              Authorization{" "}
              {data.auth.type !== "none" && data.auth.type !== "inherit" && (
                <span className="size-8 rounded-full bg-action" />
              )}
            </TabsTab>
            <TabsTab value="pre-request" className={PANEL_SCRIPT_TAB_CLASS}>
              Pre-request Script
              {Boolean(data.pre_request_script?.trim()) && (
                <span className="size-6 rounded-full bg-indigo-500 dark:bg-indigo-400 shrink-0" />
              )}
            </TabsTab>
            <TabsTab value="post-request" className={PANEL_SCRIPT_TAB_CLASS}>
              Post-request Script
              {Boolean(data.post_request_script?.trim()) && (
                <span className="size-6 rounded-full bg-indigo-500 dark:bg-indigo-400 shrink-0" />
              )}
            </TabsTab>
            <TabsTab value="settings" className={PANEL_TAB_CLASS}>
              Settings
            </TabsTab>
            <TabsTab value="variables" className={cn(PANEL_ACCESSORY_TAB_CLASS, "ml-auto")}>
              Variables
              {missingVariables.length > 0 && (
                <span
                  className="size-6 rounded-full bg-[#B42318]"
                  title={`${missingVariables.length} unresolved variables`}
                />
              )}
            </TabsTab>
            <TabsIndicator className={TAB_INDICATOR_CLASS} />
          </TabsList>
        </div>

        <div data-slot="stack">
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
                <div className={cn(SECTION_BAR_CLASS, "justify-between")}>
                  <span className="text-[13px] font-semibold text-secondary">Path Variables</span>
                </div>
                <div className="min-w-0 w-full">
                  <table className="w-full table-fixed border-collapse text-body">
                    <thead className="border-b border-line bg-subtle/20 text-left text-caption uppercase text-secondary">
                      <tr>
                        <th className="w-[34%] px-10 py-8 text-[12px] font-semibold">Parameter</th>
                        <th className="px-10 py-8 text-[12px] font-semibold">Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pathVariables.map((name) => (
                        <tr key={name} className={TABLE_ROW_CLASS}>
                          <td
                            className={cn(
                              TABLE_CELL_CLASS,
                              "font-mono text-[13px] font-medium text-primary",
                            )}
                          >
                            :{name}
                          </td>
                          <td className="break-all px-10 py-5 text-caption text-secondary">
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

            <p className="shrink-0 border-t border-line px-12 py-8 text-caption text-secondary">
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
            <SettingsEditor
              data={data}
              onChange={patchData}
              tunnelOptions={tunnelOptions}
              activeCollection={activeCollection}
              onOpenTunnelWizard={onOpenTunnelWizard}
            />
          </TabsContent>
        </div>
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
      <div className={SECTION_BAR_CLASS}>
        <div className="flex items-center gap-10">
          <span className="text-label-small font-medium text-secondary">Active Environment:</span>
          <Select
            value={activeEnvId ?? "none"}
            items={[
              { value: "none", label: "No environment" },
              ...(environments?.map((e) => ({ value: e.id, label: e.name })) ?? []),
            ]}
            onValueChange={(v) => onSelectEnvironment?.(v === "none" ? null : v)}
          >
            <SelectTrigger className="h-24 w-180 border-line bg-canvas text-caption">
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
            className="h-24 text-caption gap-6"
          >
            <Variable className="size-12 text-secondary" />
            Manage Environments
          </Button>
        )}
      </div>

      {/* Unresolved Variables Banner */}
      {missingVariables.length > 0 && (
        <div className="border-b border-line bg-[#f59e0b]/10 px-12 py-8 text-caption text-[#92400e] dark:text-[#fbbf24]">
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
          <div className="flex shrink-0 items-center justify-between border-b border-line bg-subtle/25 px-12 py-6">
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
  const bodyEditorRef = useRef<Parameters<NonNullable<CodeEditorProps["onReady"]>>[0] | null>(null);
  const [binaryDragActive, setBinaryDragActive] = useState(false);
  const [jsonError, setJsonError] = useState<string | null>(null);

  const binaryMeta = useMemo(
    () => (data.body_type === "binary" ? parseBinaryMeta(data.body_content) : null),
    [data.body_type, data.body_content],
  );

  // Derive current Content-Type from headers or body_type
  const currentHeaderCT = useMemo(() => {
    return data.headers.find((h) => h.name.toLowerCase() === "content-type" && h.enabled)?.value;
  }, [data.headers]);

  const selectedContentType = useMemo(() => {
    if (data.body_type === "none") return "none";
    if (data.body_type === "x-www-form-urlencoded") return "application/x-www-form-urlencoded";
    if (data.body_type === "form-data") return "multipart/form-data";
    if (data.body_type === "binary") return "application/octet-stream";
    if (currentHeaderCT) {
      const match = CONTENT_TYPES.find(
        (ct) => ct.value.toLowerCase() === currentHeaderCT.toLowerCase().split(";")[0]?.trim(),
      );
      if (match && match.bodyType === data.body_type) return match.value;
    }
    if (data.body_type === "json") return "application/json";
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
    const switchingBinary = (opt.bodyType === "binary") !== (data.body_type === "binary");
    if (wasForm !== isForm || switchingBinary) {
      content = isForm ? "[]" : opt.bodyType === "binary" ? null : "";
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
    const nextHeaders = data.headers.slice();
    const existingIndex = nextHeaders.findIndex((h) => h.name.toLowerCase() === "content-type");
    if (activeOption.value === "none") {
      if (existingIndex >= 0) nextHeaders.splice(existingIndex, 1);
    } else if (existingIndex >= 0) {
      nextHeaders[existingIndex] = {
        ...nextHeaders[existingIndex]!,
        value: activeOption.value,
        enabled: true,
      };
    } else {
      nextHeaders.push({ name: "Content-Type", value: activeOption.value, enabled: true });
    }
    onChange({ headers: nextHeaders });
    toast.info(
      activeOption.value === "none"
        ? "Removed Content-Type header"
        : `Content-Type header set to ${activeOption.value}`,
    );
  };

  const bodyLanguage =
    activeOption.monacoLang || (data.body_type === "json" ? "json" : "plaintext");
  const canBeautify =
    data.body_type === "json" ||
    (data.body_type === "raw" &&
      ["json", "xml", "html", "javascript", "css"].includes(bodyLanguage));

  const applyFormattedBody = (formatted: string) => {
    const editor = bodyEditorRef.current;
    const model = editor?.getModel();
    if (editor && model && editor.getValue() !== formatted) {
      editor.executeEdits("beautify", [{ range: model.getFullModelRange(), text: formatted }]);
      editor.pushUndoStop();
    }
    onChange({ body_content: formatted });
    setJsonError(null);
  };

  const beautify = async () => {
    const editor = bodyEditorRef.current;
    const live = editor?.getValue() ?? data.body_content ?? "";
    if (!live.trim()) {
      setJsonError(null);
      return;
    }
    if (bodyLanguage === "json") {
      try {
        applyFormattedBody(formatJsonWithTemplates(live));
        toast.success("Formatted JSON body");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Invalid JSON";
        setJsonError(msg);
        toast.error("Could not format JSON", msg);
      }
      return;
    }
    if (bodyLanguage === "xml" || bodyLanguage === "html") {
      applyFormattedBody(prettyFormatMarkup(live));
      toast.success(`Formatted ${bodyLanguage.toUpperCase()} body`);
      return;
    }
    const action = editor?.getAction("editor.action.formatDocument");
    if (editor && action) {
      await action.run();
      onChange({ body_content: editor.getValue() });
      setJsonError(null);
      toast.success("Formatted request body");
    }
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      toast.error(
        "File too large",
        `${file.name} (${formatBytes(file.size)}) exceeds the 8 MB upload limit.`,
      );
      return;
    }
    const buffer = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < buffer.length; i += 0x8000) {
      binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
    }
    const mimeType = file.type || "application/octet-stream";
    onChange({
      body_content: serializeBinaryMeta({
        filename: file.name,
        mime_type: mimeType,
        size: file.size,
        src: file.name,
        data_base64: btoa(binary),
      }),
    });
  };

  // Group options for dropdown
  const rawGroup = CONTENT_TYPES.filter((c) => c.group === "Raw");
  const structuredGroup = CONTENT_TYPES.filter((c) => c.group === "Structured");
  const binaryGroup = CONTENT_TYPES.filter((c) => c.group === "Binary");
  const othersGroup = CONTENT_TYPES.filter((c) => c.group === "Others");

  return (
    <>
      <div className={SUBTOOLBAR_CLASS}>
        <div className="flex shrink-0 items-center gap-8">
          <span className="shrink-0 whitespace-nowrap font-medium text-secondary text-[12px]">
            Content Type
          </span>

          <UiSdkSelect
            value={activeOption.value}
            onValueChange={(val) => {
              const match = CONTENT_TYPES.find((c) => c.value === val);
              if (match) setContentType(match);
            }}
          >
            <UiSdkSelectTrigger
              variant="compact"
              aria-label="Request Body Content Type"
              className="min-w-[145px] max-w-[240px] font-mono"
            >
              <UiSdkSelectValue className="flex-none" />
            </UiSdkSelectTrigger>
            <UiSdkSelectContent align="start" sideOffset={6} className="w-220 font-sans text-caption">
              <UiSdkSelectItem
                value="none"
                label="None (no body)"
                className="font-sans text-[12px]"
              >
                None (no body)
              </UiSdkSelectItem>
              <UiSdkSelectSeparator />

              <UiSdkSelectGroup>
                <UiSdkSelectGroupLabel>Raw</UiSdkSelectGroupLabel>
                {rawGroup.map((c) => (
                  <UiSdkSelectItem
                    key={c.value}
                    value={c.value}
                    label={c.label}
                    className="font-mono text-[11px]"
                  >
                    {c.label}
                  </UiSdkSelectItem>
                ))}
              </UiSdkSelectGroup>
              <UiSdkSelectSeparator />

              <UiSdkSelectGroup>
                <UiSdkSelectGroupLabel>Structured</UiSdkSelectGroupLabel>
                {structuredGroup.map((c) => (
                  <UiSdkSelectItem
                    key={c.value}
                    value={c.value}
                    label={c.label}
                    className="font-mono text-[11px]"
                  >
                    {c.label}
                  </UiSdkSelectItem>
                ))}
              </UiSdkSelectGroup>
              <UiSdkSelectSeparator />

              <UiSdkSelectGroup>
                <UiSdkSelectGroupLabel>Binary</UiSdkSelectGroupLabel>
                {binaryGroup.map((c) => (
                  <UiSdkSelectItem
                    key={c.value}
                    value={c.value}
                    label={c.label}
                    className="font-mono text-[11px]"
                  >
                    {c.label}
                  </UiSdkSelectItem>
                ))}
              </UiSdkSelectGroup>
              <UiSdkSelectSeparator />

              <UiSdkSelectGroup>
                <UiSdkSelectGroupLabel>Others</UiSdkSelectGroupLabel>
                {othersGroup.map((c) => (
                  <UiSdkSelectItem
                    key={c.value}
                    value={c.value}
                    label={c.label}
                    className="font-mono text-[11px]"
                  >
                    {c.label}
                  </UiSdkSelectItem>
                ))}
              </UiSdkSelectGroup>
            </UiSdkSelectContent>
          </UiSdkSelect>

          <UiSdkTooltip delay={360}>
            <UiSdkTooltipTrigger
              render={
                <button
                  type="button"
                  onClick={handleOverride}
                  aria-label="Sync or override Content-Type header"
                  className="inline-flex h-22 shrink-0 cursor-pointer items-center gap-5 whitespace-nowrap rounded-control border border-line bg-canvas px-8 text-[11px] font-medium text-secondary transition-colors hover:bg-subtle/60 hover:text-primary active:scale-95"
                >
                  <RotateCw className="size-11 shrink-0" />
                  <span>Override</span>
                </button>
              }
            />
            <UiSdkTooltipContent side="bottom">
              Sync or override the request Content-Type header
            </UiSdkTooltipContent>
          </UiSdkTooltip>
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-8 overflow-hidden">
          {(method === "GET" || method === "HEAD") && data.body_type !== "none" && (
            <span className="truncate text-[11px] text-amber-600 dark:text-amber-400">
              Many servers ignore a body on {method}.
            </span>
          )}
          {jsonError && (
            <span className="truncate text-[11px] text-[#B42318]">{jsonError}</span>
          )}
        </div>

        {canBeautify && (
          <div className="flex shrink-0 items-center">
            <UiSdkTooltip delay={360}>
              <UiSdkTooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={() => void beautify()}
                    aria-label={`Format ${bodyLanguage.toUpperCase()} body`}
                    className="inline-flex h-22 shrink-0 cursor-pointer items-center gap-5 whitespace-nowrap rounded-control px-8 text-[11px] font-medium text-secondary transition-colors hover:bg-subtle/60 hover:text-primary active:scale-95"
                  >
                    <Sparkles className="size-12 shrink-0" />
                    <span>Beautify</span>
                  </button>
                }
              />
              <UiSdkTooltipContent side="bottom">
                Format {bodyLanguage.toUpperCase()} body
              </UiSdkTooltipContent>
            </UiSdkTooltip>
          </div>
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
              language={bodyLanguage}
              onChange={(body_content) => {
                setJsonError(null);
                onChange({ body_content });
              }}
              ariaLabel="Request body"
              variables
              onSend={onSend}
              onSave={onSave}
              onReady={(ed) => {
                bodyEditorRef.current = ed;
              }}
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
              allowFile={data.body_type === "form-data"}
            />
          </div>
        )}
        {data.body_type === "binary" && (
          <div className="flex h-full flex-col items-start gap-12 overflow-auto p-16">
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                void pickFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />

            {binaryMeta ? (
              <div className="flex w-full max-w-[560px] items-center gap-12 rounded-xl border border-line bg-subtle/30 p-12">
                <div
                  className={cn(
                    "flex size-36 shrink-0 items-center justify-center rounded-lg border",
                    binaryMeta.data_base64
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
                  )}
                >
                  {binaryMeta.data_base64 ? (
                    <FileCheck2 className="size-18" />
                  ) : (
                    <FileWarning className="size-18" />
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <span className="truncate font-mono text-[12.5px] font-semibold text-primary">
                    {binaryMeta.filename || "Attached binary file"}
                  </span>
                  <span className="flex flex-wrap items-center gap-6 text-caption text-secondary">
                    {binaryMeta.data_base64 ? (
                      <>
                        <span className="tabular-nums">{formatBytes(binaryMeta.size)}</span>
                        <span>·</span>
                        <span className="font-mono">{binaryMeta.mime_type}</span>
                      </>
                    ) : (
                      <span className="text-amber-700 dark:text-amber-300">
                        {binaryMeta.src
                          ? `Postman reference (${binaryMeta.src}) — choose local file to attach bytes`
                          : "No file bytes attached yet — select local file"}
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-6">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => fileRef.current?.click()}
                    className="h-26 gap-5 px-10 text-caption"
                  >
                    <UploadCloud className="size-13" />
                    <span>{binaryMeta.data_base64 ? "Replace" : "Choose file"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => onChange({ body_content: null })}
                    title="Remove binary file"
                    aria-label="Remove binary file"
                    className="size-26 text-secondary hover:bg-rose-500/10 hover:text-rose-500"
                  >
                    <Trash2 className="size-13" />
                  </Button>
                </div>
              </div>
            ) : (
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileRef.current?.click();
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setBinaryDragActive(true);
                }}
                onDragLeave={() => setBinaryDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setBinaryDragActive(false);
                  void pickFile(e.dataTransfer.files?.[0]);
                }}
                className={cn(
                  "group flex w-full max-w-[560px] cursor-pointer flex-col items-center justify-center gap-8 rounded-xl border-2 border-dashed p-24 text-center transition-[color,background-color,border-color,opacity,transform]",
                  binaryDragActive
                    ? "border-action bg-action/10"
                    : "border-line hover:border-action/50 hover:bg-subtle/40",
                )}
              >
                <div className="flex size-40 items-center justify-center rounded-full border border-line bg-canvas text-action transition-transform group-hover:scale-105">
                  <UploadCloud className="size-18" />
                </div>
                <div className="flex flex-col gap-2">
                  <span className="text-[12.5px] font-semibold text-primary">
                    Click to select or drag &amp; drop a binary file
                  </span>
                  <span className="text-caption text-secondary">
                    Supports up to 8 MB · Postman <code className="font-mono">mode: &quot;file&quot;</code>{" "}
                    compatible
                  </span>
                </div>
              </div>
            )}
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
  const typeItems = useMemo(
    () => types.map((t) => ({ value: t.value, label: t.label })),
    [types],
  );
  return (
    <div className="flex max-w-520 flex-col gap-12">
      <div className="flex flex-col gap-4">
        <Label>Type</Label>
        <Select
          value={auth.type}
          items={typeItems}
          onValueChange={(v) => set({ type: v as AuthType })}
        >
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
                id="api-client-auth-password"
                name="api-client-auth-password"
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
              items={[
                { value: "header", label: "Header" },
                { value: "query", label: "Query param" },
              ]}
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

export function RouteEditor({
  value,
  onChange,
  tunnelOptions,
  allowInherit = false,
  inheritedRoute,
  readOnly = false,
  onOpenTunnelWizard,
}: {
  value: string;
  onChange: (value: string) => void;
  tunnelOptions: TunnelOption[];
  allowInherit?: boolean;
  inheritedRoute?: RouteConfig | null;
  readOnly?: boolean;
  onOpenTunnelWizard?: () => void;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, TunnelOption[]>();
    for (const o of tunnelOptions) map.set(o.group, [...(map.get(o.group) ?? []), o]);
    return [...map.entries()];
  }, [tunnelOptions]);
  const inheritedValue = useMemo(() => routeConfigToValue(inheritedRoute), [inheritedRoute]);
  const selectValue = value === "inherit" && !allowInherit ? "direct" : value;
  const selectItems = useMemo(
    () => [
      ...(allowInherit
        ? [
            {
              value: "inherit",
              label: `Inherit from collection (${shortRouteLabel(inheritedValue, tunnelOptions)})`,
            },
          ]
        : []),
      { value: "direct", label: "No proxy (Direct server egress)" },
      ...tunnelOptions.map((o) => ({ value: o.value, label: o.label })),
      ...(onOpenTunnelWizard
        ? [{ value: "__add_tunnel__", label: "Configure Tunnels & Proxies..." }]
        : []),
    ],
    [allowInherit, inheritedValue, tunnelOptions, onOpenTunnelWizard],
  );

  return (
    <div className="flex flex-col gap-6">
      <Select
        value={selectValue}
        items={selectItems}
        disabled={readOnly}
        onValueChange={(next) => {
          if (next === "__add_tunnel__") {
            onOpenTunnelWizard?.();
            return;
          }
          onChange(next);
        }}
      >
        <SelectTrigger className="h-30 w-full max-w-360 text-caption" disabled={readOnly}>
          <SelectValue placeholder="No proxy (Direct)" />
        </SelectTrigger>
        <SelectContent className="w-360">
          {allowInherit && (
            <SelectItem value="inherit" className="text-caption">
              Inherit from collection ({shortRouteLabel(inheritedValue, tunnelOptions)})
            </SelectItem>
          )}
          <SelectItem value="direct" className="text-caption">
            No proxy (Direct server egress)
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
          {onOpenTunnelWizard && (
            <>
              <SelectSeparator />
              <SelectItem value="__add_tunnel__" className="text-caption font-medium text-action">
                Configure Tunnels &amp; Proxies...
              </SelectItem>
            </>
          )}
        </SelectContent>
      </Select>
      <span className="text-caption text-secondary">
        Choose <span className="font-medium text-primary">No proxy (Direct)</span> for normal server
        egress, or route through an SSH tunnel / proxy target to reach private services. A target
        pins the URL to its origin.
      </span>
    </div>
  );
}

function SettingsEditor({
  data,
  onChange,
  tunnelOptions,
  activeCollection,
  onOpenTunnelWizard,
}: {
  data: RequestData;
  onChange: (p: Partial<RequestData>) => void;
  tunnelOptions: TunnelOption[];
  activeCollection?: CollectionDetail | null;
  onOpenTunnelWizard?: () => void;
}) {
  const resolved = useMemo(
    () => resolveEffectiveRoute(data, activeCollection?.content),
    [data, activeCollection],
  );

  return (
    <div className="flex max-w-560 flex-col gap-14">
      <Field label="Timeout (seconds)">
        <Input
          id="api-client-timeout-seconds"
          name="api-client-timeout-seconds"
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
      <Field label="Proxy / Tunnel">
        <RouteEditor
          value={resolved.selected}
          onChange={(v) => onChange(valueToRequestRoutePatch(v))}
          tunnelOptions={tunnelOptions}
          allowInherit={Boolean(activeCollection)}
          inheritedRoute={activeCollection?.content.route}
          onOpenTunnelWizard={onOpenTunnelWizard}
        />
        {resolved.inherited && activeCollection && resolved.mode !== "direct" && (
          <span className="mt-2 inline-flex w-fit items-center gap-4 rounded bg-subtle px-6 py-2 text-[11px] text-secondary">
            Inherited from collection “{activeCollection.summary.name}”
          </span>
        )}
        {!resolved.inherited &&
          activeCollection &&
          routeConfigToValue(activeCollection.content.route) !== "direct" && (
            <span className="mt-2 inline-flex w-fit items-center gap-4 rounded bg-action/10 px-6 py-2 text-[11px] font-medium text-action">
              Overriding collection route ({shortRouteLabel(routeConfigToValue(activeCollection.content.route), tunnelOptions)})
            </span>
          )}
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
