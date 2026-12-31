import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FolderInput,
  Gauge,
  Globe,
  Hash,
  Import,
  Loader2,
  Lock,
  Minimize2,
  Plus,
  ShieldCheck,
  Terminal,
  Trash2,
  WrapText,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input, Label, Textarea } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { ApiError } from "../../../api/client";
import { HTTP_METHODS, type HttpMethod } from "../api";
import { METHOD_COLORS, emptyData, parseCurl } from "../model";
import {
  type AuthConfig,
  apiClient,
  type CollectionDetail,
  type CollectionSummary,
  type EnvironmentDetail,
  type EnvironmentSummary,
  type EnvironmentVariable,
  type RequestData,
  type RequestSummary,
  type RouteConfig,
  type TeamAccess,
} from "../api";
import { mergeVariables } from "../environment-import";
import {
  downloadTextFile,
  type EnvironmentExportFormat,
  type ExportableEnvironment,
  serializeAllEnvironmentsExport,
  serializeEnvironmentExport,
} from "../export-service";
import { generateLoadScriptBundle, type LoadScriptTab } from "../load-generators";
import {
  analyzeSnippetVars,
  type DraftTab,
  formatBytes,
  routeConfigToValue,
  type SnippetLang,
  toSnippet,
  valueToRouteConfig,
} from "../model";
import { CodeEditor } from "./code-editor";
import { type CodeMirrorLanguage, CodeMirrorView } from "./codemirror-view";
import { EnvironmentImportDialog } from "./environment-import-dialog";
import { KvSection } from "./kv-section";
import { type KvRow, KvTable } from "./kv-table";
import { AuthEditor, RouteEditor, type TunnelOption } from "./request-editor";

export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    const field = Object.values(err.fields)[0];
    return field ?? err.message;
  }
  return err instanceof Error ? err.message : "Something went wrong.";
}

function FooterError({ error }: { error: string | null }) {
  return error ? <span className="mr-auto text-caption text-[#B42318]">{error}</span> : null;
}

// --- generic prompt / confirm ---

export interface PromptState {
  title: string;
  label: string;
  initial: string;
  confirm: string;
  onSubmit: (value: string) => Promise<void>;
}

export function PromptDialog({
  state,
  onClose,
}: {
  state: PromptState | null;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setValue(state?.initial ?? "");
    setError(null);
  }, [state]);

  const submit = async () => {
    if (!state || !value.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await state.onSubmit(value.trim());
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };


  return (
    <Dialog open={state !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent widthClass="max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{state?.title}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4 pt-12"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Label htmlFor="prompt-value">{state?.label}</Label>
          <Input
            id="prompt-value"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            maxLength={200}
          />
          <DialogFooter>
            <FooterError error={error} />
            <Button variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy || !value.trim()}>
              {busy && <Loader2 className="animate-spin" />}
              {state?.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface ConfirmState {
  title: string;
  message: string;
  confirm: string;
  onConfirm: () => Promise<void>;
}

export function ConfirmDialog({
  state,
  onClose,
}: {
  state: ConfirmState | null;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [state]);
  const run = async () => {
    if (!state) return;
    setBusy(true);
    try {
      await state.onConfirm();
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={state !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        widthClass="max-w-[440px]"
        className="overflow-hidden border border-line bg-canvas p-0 shadow-xl"
      >
        <div className="flex items-start gap-14 p-20">
          <div className="flex size-36 shrink-0 items-center justify-center rounded-xl border border-rose-200/80 bg-rose-50 text-rose-600 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-400">
            <AlertTriangle className="size-18" strokeWidth={1.75} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-6 pt-2 pr-18">
            <DialogTitle className="max-h-[96px] overflow-y-auto break-words [overflow-wrap:anywhere] text-[14px] font-semibold leading-snug text-primary">
              {state?.title}
            </DialogTitle>
            <DialogDescription className="max-h-[120px] overflow-y-auto break-words [overflow-wrap:anywhere] text-[12px] leading-relaxed text-secondary">
              {state?.message}
            </DialogDescription>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-8 border-t border-line bg-subtle/40 px-20 py-12">
          {error && (
            <span className="mr-auto min-w-0 flex-1 break-words text-[12px] text-rose-600 dark:text-rose-400">
              {error}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={onClose}
            className="h-32 shrink-0 rounded-lg border-line bg-canvas px-14 text-[12px] font-medium text-primary hover:bg-subtle hover:text-primary"
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={() => void run()}
            className="group/del h-32 shrink-0 gap-6 px-14 active:scale-[0.97]"
          >
            {busy ? (
              <Loader2 className="size-13 animate-spin" />
            ) : (
              <Trash2 className="size-13 transition-transform duration-200 group-hover/del:-translate-y-0.5 group-hover/del:-rotate-12" />
            )}
            <span>{state?.confirm}</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// --- save request as ---


export type NewRequestKind = "http" | "graphql" | "grpc" | "websocket" | "curl";

const REQUEST_KINDS: {
  value: NewRequestKind;
  label: string;
  color: string;
  ring: string;
  bg: string;
}[] = [
  {
    value: "http",
    label: "HTTP",
    color: "text-emerald-600 dark:text-emerald-400",
    ring: "border-emerald-500/40 bg-emerald-500/10",
    bg: "bg-emerald-500",
  },
  {
    value: "graphql",
    label: "GraphQL",
    color: "text-pink-600 dark:text-pink-400",
    ring: "border-pink-500/40 bg-pink-500/10",
    bg: "bg-pink-500",
  },
  {
    value: "grpc",
    label: "gRPC",
    color: "text-sky-600 dark:text-sky-400",
    ring: "border-sky-500/40 bg-sky-500/10",
    bg: "bg-sky-500",
  },
  {
    value: "websocket",
    label: "WebSocket",
    color: "text-amber-600 dark:text-amber-400",
    ring: "border-amber-500/40 bg-amber-500/10",
    bg: "bg-amber-500",
  },
  {
    value: "curl",
    label: "From cURL",
    color: "text-violet-600 dark:text-violet-400",
    ring: "border-violet-500/40 bg-violet-500/10",
    bg: "bg-violet-500",
  },
];

export interface CreateRequestDialogProps {
  open: boolean;
  collectionId: string;
  folderId: string | null;
  collections: CollectionSummary[];
  details: Record<string, CollectionDetail | undefined>;
  loadDetail: (id: string) => void;
  onClose: () => void;
  onCreate: (input: {
    name: string;
    method: HttpMethod;
    url: string;
    collectionId: string;
    folder: string | null;
    data?: RequestData;
  }) => Promise<void>;
}

export function CreateRequestDialog({
  open,
  collectionId: initialCollectionId,
  folderId: initialFolderId,
  collections,
  details,
  loadDetail,
  onClose,
  onCreate,
}: CreateRequestDialogProps) {
  const writable = useMemo(() => collections.filter((c) => c.access !== "read"), [collections]);
  const [kind, setKind] = useState<NewRequestKind>("http");
  const [name, setName] = useState("");
  const [method, setMethod] = useState<HttpMethod>("GET");
  const [url, setUrl] = useState("");
  const [curlText, setCurlText] = useState("");
  const [showOptions, setShowOptions] = useState(false);
  const [collectionId, setCollectionId] = useState(initialCollectionId || writable[0]?.id || "");
  const [folder, setFolder] = useState<string>(initialFolderId || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setKind("http");
      setName("");
      setMethod("GET");
      setUrl("");
      setCurlText("");
      setShowOptions(false);
      setCollectionId(initialCollectionId || writable[0]?.id || "");
      setFolder(initialFolderId || "");
      setError(null);
    }
  }, [open, initialCollectionId, initialFolderId, writable]);

  useEffect(() => {
    if (collectionId && !details[collectionId]) loadDetail(collectionId);
  }, [collectionId, details, loadDetail]);

  const parsedCurl = useMemo(() => {
    if (kind !== "curl" || !curlText.trim()) return null;
    return parseCurl(curlText);
  }, [kind, curlText]);

  const folders = details[collectionId]?.content.folders ?? [];

  const submit = async () => {
    if (!collectionId) return;
    setError(null);

    if (kind === "curl") {
      const parsed = parseCurl(curlText);
      if (!parsed) {
        setError("Enter a valid cURL command (e.g. curl https://api.example.com)");
        return;
      }
      setBusy(true);
      try {
        await onCreate({
          name: name.trim() || parsed.url || "Imported cURL",
          method: parsed.method ?? "GET",
          url: parsed.url ?? "",
          collectionId,
          folder: folder || null,
          data: parsed.data,
        });
        onClose();
      } catch (err) {
        setError(errorText(err));
      } finally {
        setBusy(false);
      }
      return;
    }

    const finalMethod: HttpMethod = kind === "graphql" ? "POST" : method;
    setBusy(true);
    try {
      await onCreate({
        name: name.trim() || "New Request",
        method: finalMethod,
        url: url.trim(),
        collectionId,
        folder: folder || null,
      });
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };


  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent widthClass={kind === "curl" ? "max-w-[600px]" : "max-w-[520px]"}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-8 text-[15px] font-semibold">
            <span>New Request</span>
          </DialogTitle>
          <DialogDescription className="text-caption text-secondary">
            Choose a request type, name, and endpoint.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-14 pt-6"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {/* Type Selector (Bruno / Postman style with full colors) */}
          <div className="flex flex-col gap-6">
            <Label className="text-[12px] font-semibold text-primary">Type</Label>
            <RadioGroup
              value={kind}
              onValueChange={(v) => {
                const next = v as NewRequestKind;
                setKind(next);
                if (next === "graphql" && method === "GET") setMethod("POST");
                setError(null);
              }}
              className="grid grid-cols-3 gap-8"
            >
              {REQUEST_KINDS.map((item) => {
                const active = kind === item.value;
                return (
                  <label
                    key={item.value}
                    className={cn(
                      "flex cursor-pointer items-center gap-8 rounded-lg border px-10 py-7 text-[12px] font-medium transition-[color,background-color,border-color,opacity,transform] select-none",
                      active
                        ? cn(item.ring, item.color, "font-semibold")
                        : "border-line bg-canvas text-secondary hover:bg-subtle/60 hover:text-primary",
                    )}
                  >
                    <RadioGroupItem value={item.value} className="shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </label>
                );
              })}
            </RadioGroup>
          </div>

          {/* Request Name */}
          <div className="flex flex-col gap-4">
            <Label htmlFor="req-name" className="text-[12px] font-semibold text-primary">
              Request Name
            </Label>
            <Input
              id="req-name"
              autoFocus
              value={name}
              placeholder={kind === "curl" ? "Optional (defaults to URL)" : "Request Name"}
              onChange={(e) => setName(e.target.value)}
              maxLength={200}
              className="h-38 text-[14px]"
            />
          </div>

          {/* URL or cURL Editor */}
          {kind === "curl" ? (
            <div className="flex flex-col gap-6">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-6 text-[12px] font-semibold text-primary">
                  <Terminal className="size-13 text-violet-500" />
                  <span>cURL Command</span>
                </Label>
                {parsedCurl && (
                  <Badge
                    variant="secondary"
                    className={cn(
                      "font-mono text-[11px] font-semibold",
                      METHOD_COLORS[parsedCurl.method ?? "GET"],
                    )}
                  >
                    {parsedCurl.method ?? "GET"} · {parsedCurl.url}
                  </Badge>
                )}
              </div>
              <div className="h-[180px] w-full overflow-hidden rounded-lg border border-line bg-canvas focus-within:border-line-focus">
                <CodeEditor
                  value={curlText}
                  language="shell"
                  onChange={setCurlText}
                  ariaLabel="cURL command"
                  wordWrap
                  lineNumbers
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <Label htmlFor="req-url" className="text-[12px] font-semibold text-primary">
                URL
              </Label>
              <div className="flex items-center overflow-hidden rounded-lg border border-line bg-field focus-within:border-line-focus focus-within:ring-2 focus-within:ring-line-focus/20">
                <Select value={method} onValueChange={(m) => setMethod(m as HttpMethod)}>
                  <SelectTrigger
                    className={cn(
                      "h-34 w-100 shrink-0 rounded-none border-0 border-r border-line bg-transparent px-10 font-mono text-[12px] font-semibold shadow-none focus:ring-0",
                      METHOD_COLORS[method],
                    )}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="w-120 font-mono">
                    {HTTP_METHODS.map((m) => (
                      <SelectItem
                        key={m}
                        value={m}
                        className={cn("text-[12px] font-semibold", METHOD_COLORS[m])}
                      >
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  id="req-url"
                  value={url}
                  placeholder={
                    kind === "websocket"
                      ? "wss://echo.websocket.org"
                      : kind === "grpc"
                        ? "grpc://localhost:50051"
                        : "Request URL"
                  }
                  onChange={(e) => setUrl(e.target.value)}
                  className="h-34 flex-1 border-0 bg-transparent px-10 text-[12px] shadow-none focus-visible:ring-0"
                />
              </div>
            </div>
          )}

          {/* Collapsible Options (Collection & Folder) */}
          {showOptions && (
            <div className="grid grid-cols-2 gap-10 rounded-lg border border-line/70 bg-subtle/30 p-10 animate-in fade-in-0 duration-150">
              <div className="flex flex-col gap-4">
                <Label className="text-[11px] font-medium text-secondary">Collection</Label>
                <Select
                  value={collectionId}
                  items={writable.map((c) => ({ value: c.id, label: c.name }))}
                  onValueChange={(id) => {
                    setCollectionId(id);
                    setFolder("");
                  }}
                >
                  <SelectTrigger className="h-30 bg-canvas text-[12px]">
                    <SelectValue placeholder="Select collection" />
                  </SelectTrigger>
                  <SelectContent className="max-w-[360px]">
                    {writable.map((c) => (
                      <SelectItem key={c.id} value={c.id} className="text-[12px]">
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-4">
                <Label className="text-[11px] font-medium text-secondary">Folder</Label>
                <Select
                  value={folder || "__root"}
                  items={[
                    { value: "__root", label: "Root (no folder)" },
                    ...folders.map((f) => ({ value: f.id, label: f.name })),
                  ]}
                  onValueChange={(v) => setFolder(v === "__root" ? "" : v)}
                >
                  <SelectTrigger className="h-30 bg-canvas text-[12px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-w-[360px]">
                    <SelectItem value="__root" className="text-[12px]">
                      Root (no folder)
                    </SelectItem>
                    {folders.map((f) => (
                      <SelectItem key={f.id} value={f.id} className="text-[12px]">
                        {f.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          <DialogFooter className="flex items-center justify-between pt-4 sm:justify-between">
            <button
              type="button"
              onClick={() => setShowOptions((v) => !v)}
              className="inline-flex items-center gap-4 text-[12px] font-medium text-action hover:opacity-80 cursor-pointer"
            >
              <span>Options</span>
              {showOptions ? <ChevronUp className="size-13" /> : <ChevronDown className="size-13" />}
            </button>

            <div className="flex items-center gap-8">
              <FooterError error={error} />
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={busy || !collectionId || (kind === "curl" && !curlText.trim())}
                className="bg-action text-white hover:bg-action/90"
              >
                {busy && <Loader2 className="animate-spin" />}
                Create
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SaveRequestDialog({
  tab,
  collections,
  details,
  loadDetail,
  onClose,
  onSave,
}: {
  tab: DraftTab | null;
  collections: CollectionSummary[];
  details: Record<string, CollectionDetail | undefined>;
  loadDetail: (id: string) => void;
  onClose: () => void;
  onSave: (input: { name: string; collectionId: string; folder: string | null }) => Promise<void>;
}) {
  const writable = useMemo(() => collections.filter((c) => c.access !== "read"), [collections]);
  const [name, setName] = useState("");
  const [collectionId, setCollectionId] = useState("");
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tab) return;
    setName(tab.name);
    setCollectionId(tab.collectionId ?? writable[0]?.id ?? "");
    setFolder(tab.folder ?? "");
    setError(null);
  }, [tab, writable]);

  useEffect(() => {
    if (collectionId && !details[collectionId]) loadDetail(collectionId);
  }, [collectionId, details, loadDetail]);

  const folders = details[collectionId]?.content.folders ?? [];

  const submit = async () => {
    if (!name.trim() || !collectionId) return;
    setBusy(true);
    setError(null);
    try {
      await onSave({ name: name.trim(), collectionId, folder: folder || null });
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };


  return (
    <Dialog open={tab !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent widthClass="max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Save request</DialogTitle>
          <DialogDescription>
            Saved requests are encrypted at rest and shared with the collection.
          </DialogDescription>
        </DialogHeader>
        {writable.length === 0 ? (
          <p className="pt-12 text-caption text-secondary">
            Create a collection first, then save requests into it.
          </p>
        ) : (
          <form
            className="flex flex-col gap-12 pt-12"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="flex flex-col gap-4">
              <Label htmlFor="save-name">Name</Label>
              <Input
                id="save-name"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={200}
              />
            </div>
            <div className="flex gap-10">
              <div className="flex flex-1 flex-col gap-4">
                <Label>Collection</Label>
                <Select
                  value={collectionId}
                  items={writable.map((c) => ({ value: c.id, label: c.name }))}
                  onValueChange={(v) => {
                    setCollectionId(v);
                    setFolder("");
                  }}
                >
                  <SelectTrigger className="h-32 text-caption">
                    <SelectValue placeholder="Choose a collection" />
                  </SelectTrigger>
                  <SelectContent className="max-w-[360px]">
                    {writable.map((c) => (
                      <SelectItem key={c.id} value={c.id} className="text-caption">
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-1 flex-col gap-4">
                <Label>Folder</Label>
                <Select
                  value={folder || "__root"}
                  items={[
                    { value: "__root", label: "Root (no folder)" },
                    ...folders.map((f) => ({ value: f.id, label: f.name })),
                  ]}
                  onValueChange={(v) => setFolder(v === "__root" ? "" : v)}
                >
                  <SelectTrigger className="h-32 text-caption">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-w-[360px]">
                    <SelectItem value="__root" className="text-caption">
                      No folder
                    </SelectItem>
                    {folders.map((f) => (
                      <SelectItem key={f.id} value={f.id} className="text-caption">
                        {f.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <FooterError error={error} />
              <Button variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={busy || !name.trim() || !collectionId}>
                {busy && <Loader2 className="animate-spin" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// --- sharing select ---

function SharingSelect({
  value,
  onChange,
  disabled,
  hasTeam = true,
}: {
  value: TeamAccess;
  onChange: (v: TeamAccess) => void;
  disabled?: boolean;
  hasTeam?: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Select
        value={value}
        items={[
          { value: "none", label: "Only me" },
          { value: "read", label: "Team can view" },
          { value: "write", label: "Team can edit" },
        ]}
        onValueChange={(v) => onChange(v as TeamAccess)}
      >
        <SelectTrigger className="h-36 w-[190px] text-caption font-medium" disabled={disabled}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end" className="w-[190px]">
          <SelectItem value="none" className="text-caption">
            Only me
          </SelectItem>
          <SelectItem value="read" disabled={!hasTeam} className="text-caption">
            Team can view
          </SelectItem>
          <SelectItem value="write" disabled={!hasTeam} className="text-caption">
            Team can edit
          </SelectItem>
        </SelectContent>
      </Select>
      {!hasTeam && (
        <span className="text-caption text-secondary">
          Join or create a team to share.
        </span>
      )}
    </div>
  );
}

// --- collection settings ---

export function CollectionSettingsDialog({
  detail,
  tunnelOptions = [],
  onOpenTunnelWizard,
  onClose,
  onSaved,
}: {
  detail: CollectionDetail | null;
  tunnelOptions?: TunnelOption[];
  onOpenTunnelWizard?: () => void;
  onClose: () => void;
  onSaved: (detail: CollectionDetail) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [sharing, setSharing] = useState<TeamAccess>("none");
  const [variables, setVariables] = useState<KvRow[]>([]);
  const [headers, setHeaders] = useState<KvRow[]>([]);
  const [auth, setAuth] = useState<AuthConfig>({ type: "none" });
  const [route, setRoute] = useState<RouteConfig>({ mode: "direct", tunnel_id: null, tunnel_target_id: null });
  const [section, setSection] = useState("general");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  const latestDetailRef = useRef<CollectionDetail | null>(null);
  const lastSavedRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const detailId = detail?.summary.id ?? null;
  useEffect(() => {
    if (!detail) {
      latestDetailRef.current = null;
      lastSavedRef.current = null;
      setSaveStatus("idle");
      return;
    }
    latestDetailRef.current = detail;
    const nextAuth = detail.content.auth.type === "inherit" ? { type: "none" as const } : detail.content.auth;
    const nextRoute: RouteConfig = detail.content.route ?? {
      mode: "direct",
      tunnel_id: null,
      tunnel_target_id: null,
    };
    const nextVars = detail.content.variables.map((v) => ({
      key: v.key,
      value: v.value,
      enabled: v.enabled,
    }));
    const nextHeaders = detail.content.headers.map((h) => ({
      key: h.name,
      value: h.value,
      enabled: h.enabled,
    }));
    lastSavedRef.current = JSON.stringify({
      id: detail.summary.id,
      name: detail.summary.name.trim(),
      description: (detail.summary.description ?? "").trim() || null,
      sharing: detail.summary.team_access,
      auth: nextAuth,
      route: nextRoute,
      variables: nextVars.filter((v) => v.key),
      headers: nextHeaders.filter((h) => h.key),
    });
    setName(detail.summary.name);
    setDescription(detail.summary.description ?? "");
    setSharing(detail.summary.team_access);
    setVariables(nextVars);
    setHeaders(nextHeaders);
    setAuth(nextAuth);
    setRoute(nextRoute);
    setSection("general");
    setSaveStatus("idle");
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId]);

  const readOnly = detail?.summary.access === "read";

  const save = (opts?: { forcePayload?: string }) => {
    const snapshot = {
      name: name.trim(),
      description: description.trim() || null,
      sharing,
      auth,
      route,
      variables: variables.filter((v) => v.key),
      headers: headers.filter((h) => h.key),
    };
    const task = async () => {
      const current = latestDetailRef.current;
      if (!current || !snapshot.name) return;
      const payload =
        opts?.forcePayload ??
        JSON.stringify({
          id: current.summary.id,
          ...snapshot,
        });
      if (payload === lastSavedRef.current) return;
      setSaveStatus("saving");
      setError(null);
      try {
        const lastSaved = lastSavedRef.current ? JSON.parse(lastSavedRef.current) : null;
        const contentChanged =
          !lastSaved ||
          lastSaved.name !== snapshot.name ||
          lastSaved.description !== snapshot.description ||
          JSON.stringify(lastSaved.auth) !== JSON.stringify(snapshot.auth) ||
          JSON.stringify(lastSaved.route) !== JSON.stringify(snapshot.route) ||
          JSON.stringify(lastSaved.variables) !== JSON.stringify(snapshot.variables) ||
          JSON.stringify(lastSaved.headers) !== JSON.stringify(snapshot.headers);

        let next = current;
        if (!readOnly && contentChanged) {
          next = await apiClient.updateCollection(current.summary.id, {
            name: snapshot.name,
            description: snapshot.description,
            revision: current.summary.revision,
            content: {
              ...current.content,
              auth: snapshot.auth,
              route: snapshot.route,
              variables: snapshot.variables.map((v) => ({
                key: v.key,
                value: v.value,
                enabled: v.enabled,
              })),
              headers: snapshot.headers.map((h) => ({
                name: h.key,
                value: h.value,
                enabled: h.enabled,
              })),
            },
          });
          latestDetailRef.current = next;
        }
        if (current.summary.can_manage && snapshot.sharing !== next.summary.team_access) {
          const summary = await apiClient.shareCollection(current.summary.id, snapshot.sharing);
          next = { ...next, summary };
          latestDetailRef.current = next;
        }
        lastSavedRef.current = payload;
        setSaveStatus("saved");
        onSaved(next);
      } catch (err) {
        setSaveStatus("idle");
        setError(
          err instanceof ApiError && err.status === 409 && err.code === "api_client.conflict"
            ? "Someone else changed this collection. Close and reopen to get the latest version."
            : errorText(err),
        );
      }
    };
    saveQueueRef.current = saveQueueRef.current.then(task, task);
    return saveQueueRef.current;
  };

  const handleClose = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const current = latestDetailRef.current;
    if (current && name.trim() && (!readOnly || current.summary.can_manage)) {
      const payload = JSON.stringify({
        id: current.summary.id,
        name: name.trim(),
        description: description.trim() || null,
        sharing,
        auth,
        route,
        variables: variables.filter((v) => v.key),
        headers: headers.filter((h) => h.key),
      });
      if (payload !== lastSavedRef.current) {
        void save({ forcePayload: payload });
      }
    }
    onClose();
  };

  useEffect(() => {
    const current = latestDetailRef.current;
    if (!current || !name.trim()) return;
    if (readOnly && !current.summary.can_manage) return;
    const payload = JSON.stringify({
      id: current.summary.id,
      name: name.trim(),
      description: description.trim() || null,
      sharing,
      auth,
      route,
      variables: variables.filter((v) => v.key),
      headers: headers.filter((h) => h.key),
    });
    if (payload === lastSavedRef.current) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void save({ forcePayload: payload });
    }, 300);
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
    // Only re-run autosave when editable fields or collection change — NOT on saveStatus/error updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId, name, description, sharing, auth, route, variables, headers, readOnly]);

  const isDirty = Boolean(
    latestDetailRef.current &&
      name.trim() &&
      JSON.stringify({
        id: latestDetailRef.current.summary.id,
        name: name.trim(),
        description: description.trim() || null,
        sharing,
        auth,
        route,
        variables: variables.filter((v) => v.key),
        headers: headers.filter((h) => h.key),
      }) !== lastSavedRef.current,
  );

  return (
    <Dialog open={detail !== null} onOpenChange={(o) => !o && handleClose()}>
      <DialogContent widthClass="max-w-[720px]" className="h-[min(640px,calc(100vh-64px))]">
        <DialogHeader>
          <DialogTitle>Collection settings</DialogTitle>
          <DialogDescription>
            Variables, headers and auth here apply to every request in the collection.
            {detail && ` Owned by ${detail.summary.owner.full_name}.`}
          </DialogDescription>
        </DialogHeader>
        <Tabs
          value={section}
          onValueChange={setSection}
          variant="line"
          className="min-h-0 flex-1 flex flex-col"
        >
          <TabsList className="shrink-0">
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="variables">Variables</TabsTrigger>
            <TabsTrigger value="headers">Headers</TabsTrigger>
            <TabsTrigger value="auth">Auth</TabsTrigger>
            <TabsTrigger value="routing">Proxy / Tunnel</TabsTrigger>
          </TabsList>
          <TabsContent
            value="general"
            className="flex min-h-0 flex-1 flex-col gap-12 overflow-y-auto overflow-x-hidden scrollbar-minimal px-4 pb-4 pt-12"
          >
            <div className="flex flex-col gap-4">
              <Label htmlFor="col-name">Name</Label>
              <Input
                id="col-name"
                value={name}
                readOnly={readOnly}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
              />
            </div>
            <div className="flex flex-col gap-4">
              <Label htmlFor="col-desc">Description</Label>
              <Textarea
                id="col-desc"
                rows={3}
                value={description}
                readOnly={readOnly}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-4">
              <Label>Sharing</Label>
              <SharingSelect
                value={sharing}
                onChange={setSharing}
                disabled={!detail?.summary.can_manage}
              />
              {!detail?.summary.can_manage && (
                <span className="text-caption text-secondary">
                  Only the owner or a team owner can change sharing.
                </span>
              )}
            </div>
          </TabsContent>
          <TabsContent
            value="variables"
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden scrollbar-minimal px-4 pb-4 pt-4"
          >
            <KvSection
              title="Collection Variables"
              rows={variables}
              onChange={setVariables}
              keyPlaceholder="Variable"
              valuePlaceholder="Value"
              allowDescription={false}
              readOnly={readOnly}
              hint="Environment variables take precedence over collection variables with the same name."
              className="border rounded-control border-line bg-canvas overflow-hidden min-w-0 w-full"
            />
          </TabsContent>
          <TabsContent
            value="headers"
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden scrollbar-minimal px-4 pb-4 pt-4"
          >
            <KvSection
              title="Collection Headers"
              rows={headers}
              onChange={setHeaders}
              keyPlaceholder="Header"
              valuePlaceholder="Value"
              allowDescription={false}
              readOnly={readOnly}
              hint="These headers are automatically added to every request in this collection."
              className="border rounded-control border-line bg-canvas overflow-hidden min-w-0 w-full"
            />
          </TabsContent>
          <TabsContent
            value="auth"
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden scrollbar-minimal px-4 pb-4 pt-4"
          >
            <AuthEditor
              auth={auth}
              onChange={setAuth}
              inCollection
              allowInherit={false}
              readOnly={readOnly}
            />
            <p className="mt-10 text-caption text-secondary">
              Requests set to “Inherit from collection” use this.
            </p>
          </TabsContent>
          <TabsContent
            value="routing"
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden scrollbar-minimal px-4 pb-4 pt-12"
          >
            <div className="flex flex-col gap-8">
              <Label>Default Proxy / Tunnel</Label>
              <RouteEditor
                value={routeConfigToValue(route)}
                onChange={(v) => setRoute(valueToRouteConfig(v))}
                tunnelOptions={tunnelOptions}
                allowInherit={false}
                readOnly={readOnly}
                onOpenTunnelWizard={onOpenTunnelWizard}
              />
              <p className="text-caption text-secondary">
                Saved inside the collection. Requests set to “Inherit from collection” automatically
                route through this unless overridden.
              </p>
            </div>
          </TabsContent>
        </Tabs>
        <DialogFooter>
          <FooterError error={error} />
          {saveStatus !== "idle" && (
            <span className="mr-auto text-caption text-secondary flex items-center gap-6">
              {saveStatus === "saving" ? (
                <>
                  <Loader2 className="size-12 animate-spin" />
                  Saving…
                </>
              ) : (
                "Saved"
              )}
            </span>
          )}
          {isDirty && (!readOnly || detail?.summary.can_manage) && (
            <Button
              size="sm"
              disabled={!name.trim() || saveStatus === "saving"}
              onClick={() => void save()}
            >
              Save
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={handleClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// --- environments ---

export function EnvironmentsDialog({
  open,
  environments,
  initialId,
  onClose,
  onChanged,
}: {
  open: boolean;
  environments: EnvironmentSummary[];
  initialId: string | null;
  onClose: () => void;
  onChanged: (created?: EnvironmentSummary, deletedId?: string) => void;
}) {
  const [selected, setSelected] = useState<string | "new" | null>(null);
  const [detail, setDetail] = useState<EnvironmentDetail | null>(null);
  const [name, setName] = useState("");
  const [rows, setRows] = useState<KvRow[]>([]);
  const [sharing, setSharing] = useState<TeamAccess>("none");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [includeSecretsInExport, setIncludeSecretsInExport] = useState(true);

  const lastSavedRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) setSelected(initialId ?? environments[0]?.id ?? "new");
    wasOpen.current = open;
  }, [open, initialId, environments]);

  useEffect(() => {
    setError(null);
    setConfirmDelete(false);
    setSaveStatus("idle");
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!selected) return;
    if (selected === "new") {
      lastSavedRef.current = null;
      setDetail(null);
      setName("New environment");
      setRows([]);
      setSharing("none");
      return;
    }
    let cancelled = false;
    setLoading(true);
    apiClient
      .getEnvironment(selected)
      .then((d) => {
        if (cancelled) return;
        const loadedRows = d.variables.map((v) => ({
          key: v.key,
          value: v.value,
          enabled: v.enabled,
          secret: v.secret,
        }));
        lastSavedRef.current = JSON.stringify({
          id: d.summary.id,
          name: d.summary.name.trim(),
          sharing: d.summary.team_access,
          rows: loadedRows
            .filter((r) => r.key)
            .map((r) => ({ key: r.key, value: r.value, enabled: r.enabled, secret: r.secret ?? false })),
        });
        setDetail(d);
        setName(d.summary.name);
        setSharing(d.summary.team_access);
        setRows(loadedRows);
      })
      .catch((err: unknown) => !cancelled && setError(errorText(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const readOnly = detail?.summary.access === "read";
  const variables = (): EnvironmentVariable[] =>
    rows
      .filter((r) => r.key)
      .map((r) => ({ key: r.key, value: r.value, enabled: r.enabled, secret: r.secret ?? false }));

  const save = async () => {
    if (selected === "new") {
      setBusy(true);
      setError(null);
      try {
        const created = await apiClient.createEnvironment({
          name: name.trim(),
          variables: variables(),
        });
        let summary = created.summary;
        if (sharing !== "none")
          summary = await apiClient.shareEnvironment(created.summary.id, sharing);
        onChanged(summary);
        setSelected(created.summary.id);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!detail || !name.trim()) return;
    const payload = JSON.stringify({
      id: detail.summary.id,
      name: name.trim(),
      sharing,
      rows: variables(),
    });
    if (payload === lastSavedRef.current) return;
    setSaveStatus("saving");
    setError(null);
    try {
      const lastSaved = lastSavedRef.current ? JSON.parse(lastSavedRef.current) : null;
      const nextVars = variables();
      const contentChanged =
        !lastSaved ||
        lastSaved.name !== name.trim() ||
        JSON.stringify(lastSaved.rows) !== JSON.stringify(nextVars);

      let next: EnvironmentDetail = detail;
      if (contentChanged) {
        if (readOnly) {
          next = await apiClient.saveEnvironmentSecrets(
            detail.summary.id,
            rows.filter((r) => r.secret).map((r) => ({ key: r.key, value: r.value })),
          );
        } else {
          next = await apiClient.updateEnvironment(detail.summary.id, {
            name: name.trim(),
            variables: nextVars,
          });
        }
        setDetail(next);
      }
      if (detail.summary.can_manage && sharing !== next.summary.team_access) {
        next = { ...next, summary: await apiClient.shareEnvironment(detail.summary.id, sharing) };
      }
      lastSavedRef.current = payload;
      setDetail(next);
      setSaveStatus("saved");
      onChanged();
    } catch (err) {
      setSaveStatus("idle");
      setError(errorText(err));
    }
  };

  useEffect(() => {
    if (!open || loading || selected === "new" || !detail || !name.trim()) return;
    const payload = JSON.stringify({
      id: detail.summary.id,
      name: name.trim(),
      sharing,
      rows: rows
        .filter((r) => r.key)
        .map((r) => ({ key: r.key, value: r.value, enabled: r.enabled, secret: r.secret ?? false })),
    });
    if (payload === lastSavedRef.current) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void save();
    }, 500);
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
    // Only re-run autosave when editable fields or environment change — NOT on saveStatus/error updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loading, selected, detail, name, sharing, rows, readOnly]);

  const remove = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      await apiClient.deleteEnvironment(detail.summary.id);
      onChanged(undefined, detail.summary.id);
      setSelected(environments.find((e) => e.id !== detail.summary.id)?.id ?? "new");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const currentExportable = (): ExportableEnvironment => ({
    ...(detail?.summary.id ? { id: detail.summary.id } : {}),
    name: name.trim() || detail?.summary.name || "Environment",
    variables: variables(),
  });

  const exportSingle = (format: EnvironmentExportFormat) => {
    const target = currentExportable();
    const { filename, content, mimeType, label } = serializeEnvironmentExport(target, format, {
      includeSecrets: includeSecretsInExport,
    });
    downloadTextFile(filename, content, mimeType);
    toast.success(`Exported "${target.name}" as ${label}`);
  };

  const copyEnvDotenv = async () => {
    const target = currentExportable();
    const { content } = serializeEnvironmentExport(target, "dotenv", {
      includeSecrets: includeSecretsInExport,
    });
    try {
      await navigator.clipboard.writeText(content);
      toast.success(`Copied "${target.name}" as .env`);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  const exportAllEnvironments = async (format: "postman" | "tester") => {
    if (environments.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const resolved = await Promise.all(
        environments.map(async (env): Promise<ExportableEnvironment> => {
          if (detail?.summary.id === env.id) {
            return currentExportable();
          }
          const loaded = await apiClient.getEnvironment(env.id);
          return {
            id: loaded.summary.id,
            name: loaded.summary.name,
            variables: loaded.variables,
          };
        }),
      );
      const { filename, content, mimeType, label } = serializeAllEnvironmentsExport(
        resolved,
        format,
        { includeSecrets: includeSecretsInExport },
      );
      downloadTextFile(filename, content, mimeType);
      toast.success(`Exported ${resolved.length} environment(s) as ${label}`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const secretModeMenu = (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>Secret variables</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={includeSecretsInExport ? "include" : "redact"}
        onValueChange={(val) => setIncludeSecretsInExport(val === "include")}
      >
        <DropdownMenuRadioItem value="include" closeOnClick={false}>
          Include secret values
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="redact" closeOnClick={false}>
          Redact secret values
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        widthClass="max-w-[840px]"
        className="h-[min(620px,calc(100vh-64px))] p-0 overflow-hidden"
      >
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="flex w-[220px] shrink-0 flex-col border-r border-line bg-subtle/30">
            <div className="flex items-center justify-between border-b border-line px-14 py-12">
              <span className="text-body font-semibold text-primary">Environments</span>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setImportOpen(true)}
                  title="Import environments"
                  aria-label="Import environments"
                  className="text-secondary hover:text-primary transition-colors"
                >
                  <Import className="size-14" />
                </Button>
                {environments.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        disabled={busy}
                        title="Export all environments"
                        aria-label="Export all environments"
                        className="text-secondary hover:text-primary transition-colors"
                      >
                        <Download className="size-14" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" side="bottom" className="w-[220px]">
                      <DropdownMenuLabel>Export all ({environments.length})</DropdownMenuLabel>
                      <DropdownMenuItem onClick={() => void exportAllEnvironments("postman")}>
                        Postman JSON (.json)
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => void exportAllEnvironments("tester")}>
                        Tester JSON (.json)
                      </DropdownMenuItem>
                      {secretModeMenu}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setSelected("new")}
                  title="New environment"
                  aria-label="New environment"
                  className="text-secondary hover:text-primary transition-colors"
                >
                  <Plus className="size-14" />
                </Button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden p-8 scrollbar-minimal">
              {environments.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => setSelected(e.id)}
                  className={cn(
                    "flex items-center gap-6 rounded-control px-10 py-7 text-left text-caption transition-colors cursor-pointer",
                    selected === e.id
                      ? "bg-canvas font-medium text-primary shadow-xs border border-line/60"
                      : "text-secondary hover:bg-canvas/60 hover:text-primary",
                  )}
                >
                  <span className="truncate">{e.name}</span>
                  <span className="ml-auto text-caption tabular-nums text-secondary/60">
                    {e.variable_count}
                  </span>
                </button>
              ))}
              {selected === "new" && (
                <div className="rounded-control bg-canvas px-10 py-7 text-caption font-medium text-primary shadow-xs border border-line/60">
                  New environment
                </div>
              )}
            </div>
          </div>

          <div className="flex min-w-0 flex-1 flex-col p-24 overflow-hidden">
            <DialogHeader className="pr-24 pb-14">
              <DialogTitle>
                {selected === "new"
                  ? "Create environment"
                  : (detail?.summary.name ?? "Environment")}
              </DialogTitle>
              <DialogDescription>
                Secret values are encrypted per person: teammates see the variable but set their own
                value.
              </DialogDescription>
            </DialogHeader>
            {loading ? (
              <div className="flex flex-1 items-center justify-center">
                <Loader2 className="size-16 animate-spin text-secondary" />
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col gap-16 overflow-y-auto overflow-x-hidden pt-16 pr-2 scrollbar-minimal">
                <div className="flex items-end gap-12 shrink-0">
                  <div className="flex min-w-0 flex-1 flex-col gap-6">
                    <Label htmlFor="env-name">Name</Label>
                    <Input
                      id="env-name"
                      value={name}
                      readOnly={readOnly}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={80}
                      className="h-36"
                    />
                  </div>
                  <div className="flex shrink-0 flex-col gap-6">
                    <Label>Sharing</Label>
                    <SharingSelect
                      value={sharing}
                      onChange={setSharing}
                      disabled={selected !== "new" && !detail?.summary.can_manage}
                    />
                  </div>
                </div>
                {readOnly && (
                  <Badge variant="info" className="self-start">
                    View only · you can still set your own values for secret variables
                  </Badge>
                )}
                <KvSection
                  title="Environment Variables"
                  rows={rows}
                  onChange={setRows}
                  keyPlaceholder="Variable"
                  valuePlaceholder="Value"
                  allowSecret
                  allowDescription={false}
                  readOnly={readOnly}
                  secretValuesOnly={readOnly}
                  headerRight={
                    !readOnly ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          setRows((prev) => [
                            ...prev,
                            { key: "", value: "", enabled: true, secret: true },
                          ])
                        }
                        className="h-24 gap-4 px-8 text-[11px] font-medium text-primary hover:bg-subtle"
                        title="Add a new encrypted secret variable"
                      >
                        <Lock className="size-11 text-[#b45309] dark:text-amber-400" />
                        <span>Add Secret</span>
                      </Button>
                    ) : null
                  }
                  className="border rounded-control border-line bg-canvas overflow-hidden min-w-0 w-full shrink-0"
                />
              </div>
            )}
            <DialogFooter className="pt-16 mt-16">
              <FooterError error={error} />
              {selected !== "new" && saveStatus !== "idle" && (
                <span className="text-caption text-secondary flex items-center gap-6">
                  {saveStatus === "saving" ? (
                    <>
                      <Loader2 className="size-12 animate-spin" />
                      Saving…
                    </>
                  ) : (
                    "Saved"
                  )}
                </span>
              )}
              {detail?.summary.can_manage && selected !== "new" && (
                <Button
                  variant={confirmDelete ? "destructive" : "ghost"}
                  size="sm"
                  className="mr-auto"
                  disabled={busy}
                  onClick={() => (confirmDelete ? void remove() : setConfirmDelete(true))}
                >
                  <Trash2 className="size-14" />
                  {confirmDelete ? "Confirm delete" : "Delete"}
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || loading}
                    aria-label="Export environment"
                  >
                    <Download className="size-14 mr-6" />
                    Export
                    <ChevronDown className="size-12 ml-4 text-secondary" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" className="w-[250px]">
                  <DropdownMenuLabel>Export format</DropdownMenuLabel>
                  <DropdownMenuItem onClick={() => exportSingle("postman")}>
                    Postman environment (.json)
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => exportSingle("tester")}>
                    Tester environment (.json)
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => exportSingle("dotenv")}>
                    DotEnv file (.env)
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => void copyEnvDotenv()}>
                    <Copy className="size-12 mr-6 text-secondary" />
                    Copy as .env
                  </DropdownMenuItem>
                  {secretModeMenu}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button variant="outline" size="sm" onClick={onClose}>
                Close
              </Button>
              {selected === "new" && (
                <Button
                  size="sm"
                  disabled={busy || loading || !name.trim()}
                  onClick={() => void save()}
                >
                  {busy && <Loader2 className="size-14 animate-spin mr-6" />}
                  Create
                </Button>
              )}
            </DialogFooter>
          </div>
        </div>
      </DialogContent>
      <EnvironmentImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        mergeTarget={
          selected && !loading
            ? {
                name:
                  selected === "new" ? name || "New environment" : (detail?.summary.name ?? name),
                readOnly,
              }
            : null
        }
        onMerge={(incoming) => {
          setRows((prev) =>
            mergeVariables(
              prev
                .filter((r) => r.key)
                .map((r) => ({
                  key: r.key,
                  value: r.value,
                  enabled: r.enabled,
                  secret: r.secret ?? false,
                })),
              incoming,
            ),
          );
          setError(null);
        }}
        onCreated={(created) => {
          onChanged();
          if (created[0]) setSelected(created[0].id);
        }}
      />
    </Dialog>
  );
}

// --- code export ---

const LANGS: { value: SnippetLang; label: string; language: CodeMirrorLanguage; ext: string }[] = [
  { value: "curl", label: "cURL", language: "shell", ext: "sh" },
  { value: "curl-ps", label: "PowerShell", language: "powershell", ext: "ps1" },
  { value: "fetch", label: "fetch", language: "javascript", ext: "js" },
  { value: "axios", label: "Axios", language: "javascript", ext: "js" },
  { value: "python", label: "requests", language: "python", ext: "py" },
  { value: "httpx", label: "httpx", language: "python", ext: "py" },
  { value: "go", label: "Go", language: "plaintext", ext: "go" },
  { value: "rust", label: "Rust", language: "plaintext", ext: "rs" },
  { value: "httpie", label: "HTTPie", language: "shell", ext: "sh" },
];

export function CodeDialog({
  tab,
  activeCollection,
  activeEnvironment,
  sessionVars,
  tunnelOptions,
  onClose,
}: {
  tab: DraftTab | null;
  activeCollection?: CollectionDetail | null;
  activeEnvironment?: EnvironmentDetail | null;
  sessionVars?: Record<string, string>;
  tunnelOptions?: TunnelOption[];
  onClose: () => void;
}) {
  const [lang, setLang] = useState<SnippetLang>("curl");
  const [copied, setCopied] = useState(false);
  const [wordWrap, setWordWrap] = useState(false);
  const [lineNumbers, setLineNumbers] = useState(true);
  const [compact, setCompact] = useState(false);
  const [verbose, setVerbose] = useState(false);
  const [includeTimeout, setIncludeTimeout] = useState(false);
  const [includeCollection, setIncludeCollection] = useState(true);
  const [resolveVariables, setResolveVariables] = useState(false);
  const [includeProxy, setIncludeProxy] = useState(false);

  const langSpec = LANGS.find((l) => l.value === lang) ?? LANGS[0]!;
  const supportsShellOpts = lang === "curl" || lang === "curl-ps" || lang === "httpie";
  const hasCollection = Boolean(activeCollection);

  const varSummary = useMemo(
    () =>
      tab && resolveVariables
        ? analyzeSnippetVars(tab, {
            collection: activeCollection,
            includeCollection: hasCollection && includeCollection,
            environment: activeEnvironment,
            sessionVars,
          })
        : { resolvedCount: 0, maskedSecrets: [] },
    [tab, resolveVariables, activeCollection, hasCollection, includeCollection, activeEnvironment, sessionVars],
  );

  const code = useMemo(
    () =>
      tab
        ? toSnippet(tab, lang, {
            collection: activeCollection,
            includeCollection: hasCollection && includeCollection,
            resolveVariables,
            environment: activeEnvironment,
            sessionVars,
            includeProxy,
            tunnelOptions,
            compact,
            verbose,
            includeTimeout,
          })
        : "",
    [
      tab,
      lang,
      activeCollection,
      hasCollection,
      includeCollection,
      resolveVariables,
      activeEnvironment,
      sessionVars,
      includeProxy,
      tunnelOptions,
      compact,
      verbose,
      includeTimeout,
    ],
  );

  const lineCount = useMemo(() => (code ? code.split("\n").length : 0), [code]);
  const byteSize = useMemo(() => new TextEncoder().encode(code).length, [code]);
  const missingUrl = Boolean(tab && !tab.url.trim());

  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    toast.success(`Copied ${langSpec.label} snippet`);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const download = () => {
    if (!tab) return;
    const slug = (tab.name || "request").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").slice(0, 40) || "request";
    downloadTextFile(`${slug}.${langSpec.ext}`, code, "text/plain;charset=utf-8");
  };

  const toggleBtn = (active: boolean) =>
    cn(
      "inline-flex h-22 shrink-0 cursor-pointer items-center gap-4 rounded-control border px-7 text-[11px] font-medium transition-colors",
      active
        ? "border-action/30 bg-action/10 text-action"
        : "border-transparent text-secondary hover:bg-subtle hover:text-primary",
    );

  return (
    <Dialog open={tab !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        widthClass="max-w-[780px]"
        className="flex h-[min(540px,calc(100vh-48px))] min-h-0 flex-col gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="shrink-0 border-b border-line px-14 py-10 pr-40">
          <div className="flex items-center gap-8">
            <DialogTitle className="text-[14px] font-semibold leading-tight">
              Generate code
            </DialogTitle>
            {tab && (
              <span className="inline-flex min-w-0 items-center gap-5 rounded-control border border-line/70 bg-subtle/50 px-6 py-1.5 text-[11px]">
                <span className={cn("font-mono font-semibold", METHOD_COLORS[tab.method])}>
                  {tab.method}
                </span>
                <span className="max-w-[340px] truncate font-mono text-secondary">
                  {tab.url.trim() || "Untitled request"}
                </span>
              </span>
            )}
          </div>
          <DialogDescription className="mt-2 flex flex-wrap items-center gap-6 text-[12px]">
            {resolveVariables ? (
              <>
                <span className="text-secondary">
                  Resolved {varSummary.resolvedCount}{" "}
                  {varSummary.resolvedCount === 1 ? "variable" : "variables"}.
                </span>
                {varSummary.maskedSecrets.length > 0 ? (
                  <span className="inline-flex items-center gap-4 rounded-control border border-amber-500/30 bg-amber-500/10 px-6 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    <Lock className="size-10 shrink-0" />
                    <span>
                      Kept {varSummary.maskedSecrets.length}{" "}
                      {varSummary.maskedSecrets.length === 1 ? "secret" : "secrets"} masked:{" "}
                      <code className="font-mono">{varSummary.maskedSecrets.join(", ")}</code>
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-4 rounded-control border border-emerald-500/30 bg-emerald-500/10 px-6 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="size-10 shrink-0" />
                    <span>Secrets stay masked</span>
                  </span>
                )}
              </>
            ) : (
              <span>
                Variables stay as <code className="font-mono">{"{{name}}"}</code> placeholders.
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        {/* Compact language tabs + primary actions */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-6 border-b border-line bg-canvas px-10 py-6">
          <Tabs value={lang} onValueChange={(v) => setLang(v as SnippetLang)} className="min-w-0 max-w-full">
            <TabsList className="h-26 max-w-full overflow-x-auto no-scrollbar p-2">
              {LANGS.map((l) => (
                <TabsTrigger
                  key={l.value}
                  value={l.value}
                  className="h-22 px-8 py-0 text-[12px] font-medium"
                >
                  {l.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <div className="flex shrink-0 items-center gap-4">
            <Button
              variant="outline"
              size="xs"
              className="h-26 gap-5 px-8 text-[12px]"
              onClick={download}
              disabled={!code}
              title={`Download .${langSpec.ext}`}
            >
              <Download className="size-12" />
              <span className="hidden sm:inline">.{langSpec.ext}</span>
            </Button>
            <Button
              variant="default"
              size="xs"
              className="h-26 gap-5 px-10 text-[12px]"
              onClick={() => void copy()}
              disabled={!code}
            >
              {copied ? <Check className="size-12" /> : <Copy className="size-12" />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </Button>
          </div>
        </div>

        {/* Minimal view & conversion options strip */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-line/70 bg-subtle/30 px-10 py-4">
          <div className="flex flex-wrap items-center gap-2">
            {supportsShellOpts && (
              <>
                <button
                  type="button"
                  onClick={() => setCompact((v) => !v)}
                  className={toggleBtn(compact)}
                  aria-pressed={compact}
                >
                  <Minimize2 className="size-11" />
                  <span>One-line</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVerbose((v) => !v)}
                  className={toggleBtn(verbose)}
                  aria-pressed={verbose}
                >
                  <Terminal className="size-11" />
                  <span>Verbose</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setResolveVariables((v) => !v)}
              className={toggleBtn(resolveVariables)}
              aria-pressed={resolveVariables}
              title="Resolve non-secret variables (Collection → Environment → Session). Secret keys always stay masked."
            >
              <ShieldCheck className="size-11" />
              <span>Resolve vars</span>
            </button>
            <button
              type="button"
              onClick={() => setIncludeProxy((v) => !v)}
              className={toggleBtn(includeProxy)}
              aria-pressed={includeProxy}
              title="Include proxy or SSH tunnel routing lines"
            >
              <Globe className="size-11" />
              <span>Include proxy</span>
            </button>
            <button
              type="button"
              onClick={() => setIncludeTimeout((v) => !v)}
              className={toggleBtn(includeTimeout)}
              aria-pressed={includeTimeout}
            >
              <span>Timeout</span>
            </button>
            {hasCollection && (
              <button
                type="button"
                onClick={() => setIncludeCollection((v) => !v)}
                className={toggleBtn(includeCollection)}
                aria-pressed={includeCollection}
                title="Include inherited collection headers and auth"
              >
                <span>Collection defaults</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLineNumbers((v) => !v)}
              className={toggleBtn(lineNumbers)}
              aria-pressed={lineNumbers}
              title="Toggle line numbers"
            >
              <Hash className="size-11" />
              <span>Lines</span>
            </button>
            <button
              type="button"
              onClick={() => setWordWrap((v) => !v)}
              className={toggleBtn(wordWrap)}
              aria-pressed={wordWrap}
              title="Toggle word wrap"
            >
              <WrapText className="size-11" />
              <span>Wrap</span>
            </button>
          </div>
        </div>

        {missingUrl && (
          <div className="flex shrink-0 items-center gap-6 border-b border-amber-500/30 bg-amber-500/10 px-12 py-5 text-[11px] text-amber-700 dark:text-amber-300">
            <AlertTriangle className="size-12 shrink-0" />
            <span>Enter a request URL to generate a runnable command.</span>
          </div>
        )}

        {/* Full-bleed lightweight CodeMirror 6 viewer */}
        <div className="min-h-0 flex-1 overflow-hidden bg-canvas">
          <CodeMirrorView
            value={code}
            language={langSpec.language}
            wordWrap={wordWrap}
            showLineNumbers={lineNumbers}
            ariaLabel="Generated code"
          />
        </div>

        {/* Minimal status footer */}
        <div className="flex h-24 shrink-0 items-center justify-between border-t border-line bg-subtle/25 px-12 font-mono text-[11px] text-secondary tabular-nums">
          <span>
            {langSpec.label} · {lineCount} {lineCount === 1 ? "line" : "lines"} ·{" "}
            {formatBytes(byteSize)}
          </span>
          <span className="font-sans">Powered by CodeMirror 6</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// --- duplicate / move request across collections ---

export interface TransferRequestState {
  mode: "duplicate" | "move";
  request: RequestSummary;
}

export function TransferRequestDialog({
  state,
  collections,
  details,
  loadDetail,
  onClose,
  onSubmit,
}: {
  state: TransferRequestState | null;
  collections: CollectionSummary[];
  details: Record<string, CollectionDetail | undefined>;
  loadDetail: (id: string) => void;
  onClose: () => void;
  onSubmit: (input: {
    mode: "duplicate" | "move";
    request: RequestSummary;
    targetCollectionId: string;
    folder: string | null;
    name: string;
  }) => Promise<void>;
}) {
  const writable = useMemo(() => collections.filter((c) => c.access !== "read"), [collections]);
  const [targetCollectionId, setTargetCollectionId] = useState("");
  const [folder, setFolder] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!state) return;
    const other = writable.find((c) => c.id !== state.request.collection_id);
    const defaultColId = other?.id ?? writable[0]?.id ?? "";
    setTargetCollectionId(defaultColId);
    setFolder("");
    setName(
      defaultColId === state.request.collection_id
        ? `${state.request.name} copy`
        : state.request.name,
    );
    setError(null);
  }, [state, writable]);

  useEffect(() => {
    if (targetCollectionId && !details[targetCollectionId]) {
      loadDetail(targetCollectionId);
    }
  }, [targetCollectionId, details, loadDetail]);

  const folders = details[targetCollectionId]?.content.folders ?? [];
  const isDuplicate = state?.mode === "duplicate";

  const submit = async () => {
    if (!state || !targetCollectionId) return;
    if (isDuplicate && !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        mode: state.mode,
        request: state.request,
        targetCollectionId,
        folder: folder || null,
        name: name.trim() || state.request.name,
      });
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };


  return (
    <Dialog open={state !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent widthClass="max-w-[460px]">
        <DialogHeader>
          <DialogTitle>
            {isDuplicate ? "Duplicate request to collection" : "Move request to collection"}
          </DialogTitle>
          <DialogDescription>
            {isDuplicate
              ? `Create an independent copy of "${state?.request.name ?? ""}" in another collection or folder.`
              : `Move "${state?.request.name ?? ""}" while preserving its history link and open tab.`}
          </DialogDescription>
        </DialogHeader>
        {writable.length === 0 ? (
          <p className="pt-12 text-caption text-secondary">
            No writable collections are available.
          </p>
        ) : (
          <form
            className="flex flex-col gap-12 pt-12"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {isDuplicate && (
              <div className="flex flex-col gap-4">
                <Label htmlFor="transfer-name">New request name</Label>
                <Input
                  id="transfer-name"
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={200}
                />
              </div>
            )}
            <div className="flex gap-10">
              <div className="flex flex-1 flex-col gap-4">
                <Label>Destination collection</Label>
                <Select
                  value={targetCollectionId}
                  items={writable.map((c) => ({ value: c.id, label: c.name }))}
                  onValueChange={(v) => {
                    setTargetCollectionId(v);
                    setFolder("");
                    if (isDuplicate && state) {
                      setName(
                        v === state.request.collection_id
                          ? `${state.request.name} copy`
                          : state.request.name,
                      );
                    }
                  }}
                >
                  <SelectTrigger className="h-32 text-caption">
                    <SelectValue placeholder="Choose a collection" />
                  </SelectTrigger>
                  <SelectContent className="max-w-[360px]">
                    {writable.map((c) => (
                      <SelectItem key={c.id} value={c.id} className="text-caption">
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-1 flex-col gap-4">
                <Label>Folder</Label>
                <Select
                  value={folder || "__root"}
                  items={[
                    { value: "__root", label: "Root (no folder)" },
                    ...folders.map((f) => ({ value: f.id, label: f.name })),
                  ]}
                  onValueChange={(v) => setFolder(v === "__root" ? "" : v)}
                >
                  <SelectTrigger className="h-32 text-caption">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-w-[360px]">
                    <SelectItem value="__root" className="text-caption">
                      Root (no folder)
                    </SelectItem>
                    {folders.map((f) => (
                      <SelectItem key={f.id} value={f.id} className="text-caption">
                        {f.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <FooterError error={error} />
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={busy || !targetCollectionId || (isDuplicate && !name.trim())}
                className="gap-6"
              >
                {busy ? (
                  <Loader2 className="size-13 animate-spin" />
                ) : isDuplicate ? (
                  <Copy className="size-13" />
                ) : (
                  <FolderInput className="size-13" />
                )}
                <span>{isDuplicate ? "Duplicate" : "Move"}</span>
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// --- load script preview (4 tabs: k6, payloads template, jmeter, loadrunner) ---

export interface LoadScriptDialogState {
  title: string;
  requests: Parameters<typeof generateLoadScriptBundle>[1];
  initialTab: LoadScriptTab;
  variables?: Record<string, string>;
}

const LOAD_TABS: { value: LoadScriptTab; label: string }[] = [
  { value: "k6", label: "k6 Script" },
  { value: "payloads", label: "Payload Templates" },
  { value: "jmeter", label: "JMeter (.jmx)" },
  { value: "loadrunner", label: "LoadRunner (.c)" },
];

export function LoadScriptDialog({
  state,
  onClose,
  onSendToLoadTesting,
}: {
  state: LoadScriptDialogState | null;
  onClose: () => void;
  onSendToLoadTesting: (title: string, k6Script: string) => void;
}) {
  const [tab, setTab] = useState<LoadScriptTab>("k6");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (state) {
      setTab(state.initialTab);
      setCopied(false);
    }
  }, [state]);

  const bundle = useMemo(
    () =>
      state
        ? generateLoadScriptBundle(state.title, state.requests, state.variables)
        : null,
    [state],
  );
  const current = bundle ? bundle[tab] : null;

  const copy = async () => {
    if (!current) return;
    await navigator.clipboard.writeText(current.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const download = () => {
    if (!current) return;
    const blob = new Blob([current.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = current.filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Dialog open={state !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        widthClass="max-w-[820px]"
        className="h-[min(600px,calc(100vh-64px))] flex flex-col min-h-0"
      >
        <DialogHeader>
          <DialogTitle>Load test script &amp; payload templates</DialogTitle>
          <DialogDescription>
            Payloads are minified in k6 and extracted into reusable templates across all 4 tabs.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-8 pt-12">
          <Tabs value={tab} onValueChange={(v) => setTab(v as LoadScriptTab)}>
            <TabsList className="h-28">
              {LOAD_TABS.map((item) => (
                <TabsTrigger key={item.value} value={item.value} className="py-3 text-caption">
                  {item.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="flex items-center gap-6">
            <Button variant="outline" size="sm" onClick={() => void copy()} disabled={!current}>
              {copied ? <Check className="size-13 text-emerald-500" /> : <Copy className="size-13" />}
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button variant="outline" size="sm" onClick={download} disabled={!current}>
              <Download className="size-13" />
              Download
            </Button>
            {bundle && state && (
              <Button
                size="sm"
                onClick={() => {
                  onSendToLoadTesting(state.title, bundle.k6.content);
                  onClose();
                }}
                className="gap-6"
              >
                <Gauge className="size-13" />
                Open in Load Testing
              </Button>
            )}
          </div>
        </div>
        <div className="mt-10 min-h-0 flex-1 overflow-hidden rounded-control border border-line">
          <CodeEditor
            value={current?.content ?? ""}
            language={current?.language ?? "javascript"}
            readOnly
            ariaLabel="Generated load script"
            lineNumbers
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
