import { ArrowLeft, BookmarkPlus, Play, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatBytes, formatDuration } from "../../lib/format";
import {
  clearHistory,
  type HistoryDetail,
  type HistoryEntry,
  listHistory,
  loadHistoryEntry,
} from "./api";
import { ErrorText, quietButton } from "./dialog";
import type { OperationRef } from "./documents";
import { JsonTreeViewer } from "./json-tree-viewer";
import { base64ToBytes } from "./proxy-fetch";

const PREVIEW_CHARS = 200_000;

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** A stored body as readable text: pretty JSON, plain UTF-8, or a note for binary data. */
export function bodyText(encoded: string | null, headers: { name: string; value: string }[]) {
  if (encoded === null) return null;
  const bytes = base64ToBytes(encoded);
  if (bytes.byteLength === 0) return "";
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return `Binary data, ${bytes.byteLength} bytes.`;
  }
  const type = headers.find((header) => header.name.toLowerCase() === "content-type")?.value ?? "";
  if (/json/i.test(type)) {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // Show the body as sent.
    }
  }
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}\n…` : text;
}

function statusClass(entry: HistoryEntry): string {
  if (entry.status === null || entry.status >= 400) return "text-error";
  return "text-primary";
}

function when(at: number): string {
  return new Date(at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export interface HistoryPanelProps {
  workspaceId: string;
  operations: OperationRef[];
  /** Changes whenever a request finishes, so the list reloads. */
  refreshKey: number;
  saveHistory: boolean;
  targetName: (id: string) => string;
  onSaveExample?: (entry: HistoryEntry, body: unknown, contentType: string) => void;
  onReplayRequest?: (entry: HistoryEntry, detail: HistoryDetail) => void;
}

export function HistoryPanel({
  workspaceId,
  operations,
  refreshKey,
  saveHistory,
  targetName,
  onSaveExample,
  onReplayRequest,
}: HistoryPanelProps) {
  const [operation, setOperation] = useState("");
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<HistoryDetail | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const response = await listHistory(workspaceId, operation || null);
      setEntries(response.entries);
    } catch (caught) {
      setError(message(caught, "Could not load the history."));
    }
  }, [workspaceId, operation]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey only signals a reload.
  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  useEffect(() => {
    setSelected(null);
  }, [workspaceId]);

  const open = async (entry: HistoryEntry) => {
    setBusy(true);
    setError(null);
    try {
      setSelected(await loadHistoryEntry(workspaceId, entry.id));
    } catch (caught) {
      setError(message(caught, "Could not open the entry."));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (entryId: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await clearHistory(workspaceId, entryId);
      if (entryId === null || selected?.entry.id === entryId) setSelected(null);
      await refresh();
    } catch (caught) {
      setError(message(caught, "Could not delete the history."));
    } finally {
      setBusy(false);
    }
  };

  if (selected) {
    const { entry } = selected;
    const request = bodyText(selected.requestBodyBase64, selected.requestHeaders);
    const response = bodyText(selected.responseBodyBase64, selected.responseHeaders);
    const responseContentType =
      selected.responseHeaders.find((h) => h.name.toLowerCase() === "content-type")?.value ??
      "application/json";

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center gap-4 border-b border-line px-8 py-6">
          <button type="button" onClick={() => setSelected(null)} className={quietButton}>
            <ArrowLeft aria-hidden="true" className="size-14" />
            History
          </button>
          <span className="flex-1" />
          {onReplayRequest && (
            <button
              type="button"
              onClick={() => onReplayRequest(entry, selected)}
              className={quietButton}
              title="Open this request in Workbench"
            >
              <Play aria-hidden="true" className="size-14 text-emerald-500" />
              <span className="text-caption font-medium">Replay</span>
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void remove(entry.id)}
            className={quietButton}
          >
            <Trash2 aria-hidden="true" className="size-14" />
            Delete
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-12 text-caption">
          {entry.label && (
            <p className="font-semibold text-primary text-label mb-2">{entry.label}</p>
          )}
          <p className="break-all font-mono text-primary">
            <span className="font-semibold text-action">{entry.method}</span> {entry.url}
          </p>
          <p className={`mt-4 ${statusClass(entry)}`}>
            {entry.status === null ? (entry.errorCode ?? "Failed") : `HTTP ${entry.status}`} ·{" "}
            {entry.durationMs} ms · {entry.sizeBytes} bytes · {when(entry.createdAt)}
            {entry.tunnelTargetId && ` · via ${targetName(entry.tunnelTargetId)}`}
          </p>
          {selected.errorMessage && <ErrorText>{selected.errorMessage}</ErrorText>}
          <Exchange
            title="Request"
            headers={selected.requestHeaders}
            body={request}
            truncated={selected.requestBodyTruncated}
          />
          <Exchange
            title="Response"
            headers={selected.responseHeaders}
            body={response}
            truncated={selected.responseBodyTruncated}
            onSaveExample={
              onSaveExample
                ? (parsed) => onSaveExample(entry, parsed, responseContentType)
                : undefined
            }
          />
          <p className="mt-12 text-secondary">
            Authorization, cookies, API keys and similar values are redacted before saving.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-4 border-b border-line px-8 py-6">
        <select
          aria-label="Filter by request"
          value={operation}
          onChange={(event) => setOperation(event.target.value)}
          className="h-28 min-w-0 flex-1 rounded-input border border-line bg-field px-6 font-mono text-caption text-primary"
        >
          <option value="">All requests</option>
          {operations.map((op) => (
            <option key={op.key} value={op.key}>
              {`${op.method.toUpperCase()} ${op.path}`}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Refresh history"
          title="Refresh"
          onClick={() => void refresh()}
          className={quietButton}
        >
          <RefreshCw aria-hidden="true" className="size-14" />
        </button>
        <button
          type="button"
          disabled={busy || !entries?.length}
          onClick={() => void remove(null)}
          className={quietButton}
        >
          <Trash2 aria-hidden="true" className="size-14" />
          Clear
        </button>
      </div>
      {error && (
        <div className="px-12 pt-8">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      {!saveHistory && (
        <p className="border-b border-line px-12 py-8 text-caption text-secondary">
          This workspace doesn't save new requests. Turn history on in Requests settings.
        </p>
      )}
      <ol className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
        {entries?.length === 0 && (
          <li className="p-12 text-caption text-secondary">
            Requests you send are listed here. Only you can see your history.
          </li>
        )}
        {entries?.map((entry) => (
          <li key={entry.id} className="border-b border-line">
            <button
              type="button"
              disabled={busy}
              onClick={() => void open(entry)}
              className="flex w-full flex-col gap-2 px-12 py-8 text-left hover:bg-subtle focus-visible:outline-2 focus-visible:outline-line-focus"
            >
              <span className="flex w-full items-center gap-8">
                <span className="w-56 shrink-0 font-mono text-caption font-semibold text-primary">
                  {entry.method}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-caption text-primary">
                  {entry.label ? (
                    <span>
                      <strong className="text-primary">{entry.label}</strong>{" "}
                      <span className="text-secondary text-[11px] font-normal">({entry.url})</span>
                    </span>
                  ) : (
                    entry.url
                  )}
                </span>
                <span className={`shrink-0 text-caption ${statusClass(entry)}`}>
                  {entry.status ?? "error"}
                </span>
              </span>
              <span className="text-caption text-secondary">
                {when(entry.createdAt)} · {entry.durationMs} ms
                {entry.tunnelTargetId && ` · via ${targetName(entry.tunnelTargetId)}`}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Exchange({
  title,
  headers,
  body,
  truncated,
  onSaveExample,
}: {
  title: string;
  headers: { name: string; value: string }[];
  body: string | null;
  truncated: boolean;
  onSaveExample?: (parsed: unknown) => void;
}) {
  const [viewMode, setViewMode] = useState<"tree" | "formatted" | "raw">("tree");
  const [savedExample, setSavedExample] = useState(false);

  const parsedJson = useMemo(() => {
    if (!body) return null;
    try {
      return JSON.parse(body);
    } catch {
      return null;
    }
  }, [body]);

  const handleSave = () => {
    if (!onSaveExample) return;
    onSaveExample(parsedJson ?? body);
    setSavedExample(true);
    window.setTimeout(() => setSavedExample(false), 2000);
  };

  return (
    <section className="mt-12">
      <div className="flex items-center justify-between">
        <h3 className="text-label-strong text-primary">{title}</h3>
        <div className="flex items-center gap-6">
          {parsedJson !== null && (
            <div className="flex items-center rounded-control border border-line bg-field p-2 text-caption">
              <button
                type="button"
                onClick={() => setViewMode("tree")}
                className={`rounded px-6 py-1 ${viewMode === "tree" ? "bg-subtle text-primary font-medium" : "text-secondary hover:text-primary"}`}
              >
                Tree
              </button>
              <button
                type="button"
                onClick={() => setViewMode("formatted")}
                className={`rounded px-6 py-1 ${viewMode === "formatted" ? "bg-subtle text-primary font-medium" : "text-secondary hover:text-primary"}`}
              >
                Pretty
              </button>
              <button
                type="button"
                onClick={() => setViewMode("raw")}
                className={`rounded px-6 py-1 ${viewMode === "raw" ? "bg-subtle text-primary font-medium" : "text-secondary hover:text-primary"}`}
              >
                Raw
              </button>
            </div>
          )}
          {title === "Response" && onSaveExample && body && (
            <button
              type="button"
              onClick={handleSave}
              className={`${quietButton} text-caption`}
              title="Save response as an OpenAPI example"
            >
              <BookmarkPlus aria-hidden="true" className="size-14" />
              {savedExample ? "Saved!" : "Save Example"}
            </button>
          )}
        </div>
      </div>
      {headers.length > 0 && (
        <dl className="mt-4 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-8 gap-y-2 font-mono">
          {headers.map((header, index) => (
            <div key={`${header.name}:${index}`} className="contents">
              <dt className="truncate text-secondary">{header.name}</dt>
              <dd className="break-all text-primary">{header.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {body !== null && body !== "" && (
        <div className="mt-6">
          {parsedJson !== null && viewMode === "tree" ? (
            <div className="max-h-360 overflow-hidden rounded-control border border-line bg-field">
              <JsonTreeViewer data={parsedJson} className="max-h-360" />
            </div>
          ) : (
            <pre className="max-h-320 overflow-auto whitespace-pre-wrap break-words rounded-control bg-subtle/60 p-6 font-mono text-secondary">
              {body}
            </pre>
          )}
        </div>
      )}
      {truncated && (
        <p className="mt-4 text-secondary">Only the first 256 KB of this body was saved.</p>
      )}
    </section>
  );
}
