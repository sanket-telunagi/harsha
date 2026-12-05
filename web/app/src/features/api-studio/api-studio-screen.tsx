import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  BookOpen,
  CodeXml,
  Download,
  FileUp,
  FolderPlus,
  Gauge,
  History,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Terminal,
  Trash2,
  Waypoints,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerChanges } from "@/api/live-sync";
import { ErrorBoundary } from "@/components/error-boundary";
import { Badge } from "@/components/ui/badge";
import { type Tunnel, tunnelsApi, type UserTarget } from "@/features/tunnels";
import { ApiError } from "../../api/client";
import { AppLayout } from "../../shell/app-layout";
import {
  createWorkspace,
  deleteWorkspace,
  type Environment,
  emptyContent,
  type HistoryDetail,
  type HistoryEntry,
  listWorkspaces,
  loadWorkspace,
  type OperationScripts,
  saveWorkspace,
  saveWorkspaceSecrets,
  shareWorkspace,
  type TeamAccess,
  type TunnelRoute,
  type WorkspaceContent,
  type WorkspaceDocument,
  type WorkspaceSettings,
  type WorkspaceSummary,
} from "./api";
import {
  dangerButton,
  ErrorText,
  fieldClass,
  primaryButton,
  quietButton,
  StudioDialog,
  secondaryButton,
} from "./dialog";
import {
  applyScriptVariables,
  listOperations,
  type OpenApiObject,
  operationKey,
  parseSource,
  saveExampleResponse,
  scalarContent,
  serverOrigins,
} from "./documents";
import { EnvironmentsDialog, validateEnvironments } from "./environments-dialog";
import { exportPostmanCollection } from "./exporter";
import { HistoryPanel } from "./history-panel";
import { ImportDialog } from "./import-dialog";
import { downloadSource, type ImportResult, interpretSource } from "./importer";
import { K6Dialog } from "./k6-dialog";
import { base64ToBytes, createProxyFetch, type RelayedResponse } from "./proxy-fetch";
import { RequestsDialog } from "./requests-dialog";
import { RunnerDialog } from "./runner-dialog";
import { ScalarReference } from "./scalar-reference";
import { createScriptsPlugin, type ScriptHost, type ScriptRun } from "./scripts/plugin";
import { ScriptsPanel } from "./scripts-panel";
import { useDarkMode } from "./use-dark-mode";
import { Workbench, type WorkbenchRequest } from "./workbench";
import { WorkspaceDialog } from "./workspace-dialog";

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";
type DialogName =
  | "import"
  | "environments"
  | "k6"
  | "workspace-new"
  | "workspace-settings"
  | "requests"
  | "runner"
  | "remove-document"
  | "collection-new"
  | "collection-rename";
type Panel = "scripts" | "history";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const ENVIRONMENT_STORAGE = "tester.apiStudio.environment.";
const TLS_STORAGE = "tester.apiStudio.tlsVerify";
const SESSION_KEY = "session";
const AUTOSAVE_MS = 1000;
const MAX_RUNS = 100;
const MAX_RELAYED = 32;
const MAX_DOCUMENTS = 50;

const selectClass =
  "h-32 min-w-0 max-w-160 sm:max-w-200 truncate rounded-input border border-line bg-field px-8 text-label text-primary focus-visible:outline-2 focus-visible:outline-line-focus disabled:opacity-60";

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  for (let index = 2; ; index += 1) {
    const candidate = `${name} (${index})`.slice(0, 80);
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function storedEnvironment(workspaceId: string, content: WorkspaceContent): string | null {
  const stored = localStorage.getItem(ENVIRONMENT_STORAGE + workspaceId);
  if (stored && content.environments.some((environment) => environment.id === stored))
    return stored;
  return content.environments[0]?.id ?? null;
}

export function ApiStudioScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as {
    team?: string;
    workspace?: string;
    doc?: string;
  };
  const teamId = search.team;
  const dark = useDarkMode();

  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [summary, setSummary] = useState<WorkspaceSummary | null>(null);
  const [name, setName] = useState("");
  const [content, setContent] = useState<WorkspaceContent>(emptyContent);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [environmentId, setEnvironmentId] = useState<string | null>(null);
  const [session, setSession] = useState<Record<string, Record<string, string>>>({});
  const [runs, setRuns] = useState<ScriptRun[]>([]);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [targetNames, setTargetNames] = useState<Record<string, string>>({});
  const [userTargets, setUserTargets] = useState<UserTarget[]>([]);
  const [tunnels, setTunnels] = useState<Tunnel[]>([]);
  // Rebuilds the Scalar document on deliberate edits only, not when scripts save variables.
  const [scalarStamp, setScalarStamp] = useState(0);
  const [scriptKey, setScriptKey] = useState<string | null>(null);
  const [tlsVerify, setTlsVerify] = useState(() => localStorage.getItem(TLS_STORAGE) !== "false");
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [studioMode, setStudioMode] = useState<"workbench" | "reference">("workbench");
  const [externalWorkbenchRequest, setExternalWorkbenchRequest] = useState<WorkbenchRequest | null>(
    null,
  );
  const [busy, setBusy] = useState(false);

  const workspaceId = search.workspace ?? workspaces?.[0]?.id ?? null;
  const canWrite = summary !== null && summary.access !== "read";

  const go = useCallback(
    (next: { workspace?: string | null; doc?: string | null }) => {
      const workspace =
        next.workspace === undefined ? search.workspace : (next.workspace ?? undefined);
      const doc = next.doc === undefined ? search.doc : (next.doc ?? undefined);
      void navigate({
        to: "/api-studio",
        search: {
          ...(teamId ? { team: teamId } : {}),
          ...(workspace ? { workspace } : {}),
          ...(doc ? { doc } : {}),
        },
        replace: true,
      });
    },
    [navigate, search.workspace, search.doc, teamId],
  );

  // Latest values for callbacks that outlive a render (autosave, Scalar hooks).
  const contentRef = useRef(content);
  const nameRef = useRef(name);
  const summaryRef = useRef(summary);
  const revisionRef = useRef(0);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);
  const tlsRef = useRef(tlsVerify);
  const sessionRef = useRef(session);
  const environmentKeyRef = useRef(SESSION_KEY);
  const scriptsRef = useRef<Record<string, OperationScripts>>({});
  const relayedRef = useRef(new Map<string, RelayedResponse>());
  summaryRef.current = summary;
  tlsRef.current = tlsVerify;
  sessionRef.current = session;

  const updateListEntry = useCallback((workspace: WorkspaceSummary) => {
    setWorkspaces(
      (current) => current?.map((item) => (item.id === workspace.id ? workspace : item)) ?? current,
    );
  }, []);

  const saveNowRef = useRef<() => Promise<void>>(async () => {});
  const scheduleSave = useCallback((delay = AUTOSAVE_MS) => {
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void saveNowRef.current(), delay);
  }, []);

  saveNowRef.current = async () => {
    const current = summaryRef.current;
    if (!current || current.access === "read" || !dirtyRef.current) return;
    if (savingRef.current) {
      pendingRef.current = true;
      return;
    }
    const sending = contentRef.current;
    const sendingName = nameRef.current;
    savingRef.current = true;
    setSaveState("saving");
    try {
      const response = await saveWorkspace(current.id, sendingName, sending, revisionRef.current);
      if (summaryRef.current?.id !== current.id) return;
      revisionRef.current = response.workspace.revision;
      setSummary(response.workspace);
      updateListEntry(response.workspace);
      setSaveError(null);
      if (contentRef.current === sending && nameRef.current === sendingName) {
        dirtyRef.current = false;
        setSaveState("saved");
      } else {
        setSaveState("dirty");
        pendingRef.current = true;
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setSaveState("conflict");
      } else {
        setSaveState("error");
        setSaveError(message(error, "Could not save the workspace."));
      }
    } finally {
      savingRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        scheduleSave();
      }
    }
  };

  const commit = useCallback(
    (next: WorkspaceContent, delay = AUTOSAVE_MS) => {
      contentRef.current = next;
      setContent(next);
      dirtyRef.current = true;
      setSaveState("dirty");
      scheduleSave(delay);
    },
    [scheduleSave],
  );

  const rename = useCallback(
    (next: string) => {
      nameRef.current = next;
      setName(next);
      dirtyRef.current = true;
      setSaveState("dirty");
      scheduleSave(0);
    },
    [scheduleSave],
  );

  const refreshList = useCallback(async () => {
    setListError(null);
    try {
      const response = await listWorkspaces();
      setWorkspaces(response.workspaces);
    } catch (error) {
      setListError(message(error, "Could not load workspaces."));
    }
  }, []);

  useServerChanges(["api-studio"], () => void refreshList());

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const applyLoaded = useCallback(
    (workspace: WorkspaceSummary, loaded: WorkspaceContent, workspaceName: string) => {
      window.clearTimeout(timerRef.current);
      dirtyRef.current = false;
      pendingRef.current = false;
      revisionRef.current = workspace.revision;
      contentRef.current = loaded;
      nameRef.current = workspaceName;
      summaryRef.current = workspace;
      setSummary(workspace);
      setName(workspaceName);
      setContent(loaded);
      setSaveState("saved");
      setSaveError(null);
      setEnvironmentId(storedEnvironment(workspace.id, loaded));
      setSession({});
      setScalarStamp((stamp) => stamp + 1);
    },
    [],
  );

  useEffect(() => {
    let active = true;
    tunnelsApi
      .userTargets()
      .then((response) => {
        if (active) {
          setUserTargets(response.targets);
          setTargetNames(
            Object.fromEntries(response.targets.map((target) => [target.id, target.name])),
          );
        }
      })
      .catch(() => {});

    tunnelsApi
      .list()
      .then((response) => {
        if (active) {
          setTunnels(response.tunnels || []);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const failedIdRef = useRef<string | null>(null);

  const load = useCallback(
    async (id: string) => {
      if (failedIdRef.current === id) return;
      setLoading(true);
      setLoadError(null);
      try {
        const response = await loadWorkspace(id);
        failedIdRef.current = null;
        applyLoaded(response.workspace, response.content, response.workspace.name);
      } catch (error) {
        failedIdRef.current = id;
        setSummary(null);
        setLoadError(message(error, "Could not open the workspace."));
        if (error instanceof ApiError && error.status === 404) {
          go({ workspace: null });
        }
      } finally {
        setLoading(false);
      }
    },
    [applyLoaded, go],
  );

  useEffect(() => {
    if (
      !workspaceId ||
      summaryRef.current?.id === workspaceId ||
      failedIdRef.current === workspaceId
    )
      return;
    if (dirtyRef.current) void saveNowRef.current();
    void load(workspaceId);
  }, [workspaceId, load]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current || savingRef.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.clearTimeout(timerRef.current);
      if (dirtyRef.current) void saveNowRef.current();
    };
  }, []);

  const activeDocument =
    content.documents.find((doc) => doc.id === search.doc) ?? content.documents[0] ?? null;
  scriptsRef.current = activeDocument?.scripts ?? {};

  const source = activeDocument?.source ?? null;
  const parsed = useMemo((): { doc: OpenApiObject | null; error: string | null } => {
    if (source === null) return { doc: null, error: null };
    try {
      return { doc: parseSource(source), error: null };
    } catch (error) {
      return { doc: null, error: message(error, "The document could not be read.") };
    }
  }, [source]);

  const operations = useMemo(() => (parsed.doc ? listOperations(parsed.doc) : []), [parsed.doc]);
  const environment = content.environments.find((item) => item.id === environmentId) ?? null;
  const environmentKey = environment?.id ?? SESSION_KEY;
  environmentKeyRef.current = environmentKey;
  const environmentRef = useRef(environment);
  environmentRef.current = environment;
  const commitRef = useRef(commit);
  commitRef.current = commit;

  const scalarDocument = useMemo(
    () =>
      parsed.doc
        ? scalarContent(
            parsed.doc,
            environmentRef.current,
            sessionRef.current[environmentKey] ?? {},
          )
        : null,
    [parsed.doc, environmentKey, scalarStamp],
  );

  const suggestedOrigins = useMemo(() => {
    const origins = new Set<string>();
    for (const doc of content.documents) {
      try {
        for (const origin of serverOrigins(parseSource(doc.source))) origins.add(origin);
      } catch {
        // Unreadable documents have no servers to suggest.
      }
    }
    return [...origins];
  }, [content.documents]);

  const host = useMemo<ScriptHost>(() => {
    const remember = (key: string, changes: Record<string, string | null>) => {
      if (Object.keys(changes).length === 0) return;
      setSession((current) => {
        const values = { ...(current[key] ?? {}) };
        for (const [name, value] of Object.entries(changes)) {
          if (value === null) delete values[name];
          else values[name] = value;
        }
        return { ...current, [key]: values };
      });
    };
    return {
      scriptsFor: (method, path) => scriptsRef.current[operationKey(method, path)],
      record: (run) => {
        setRuns((current) => [run, ...current].slice(0, MAX_RUNS));
        if (!run.output.ok) setPanel("scripts");
      },
      variablesChanged: (changes) => {
        if (Object.keys(changes).length === 0) return;
        const key = environmentKeyRef.current;
        const current = contentRef.current;
        const target = current.environments.find((item) => item.id === key);
        const writable = summaryRef.current !== null && summaryRef.current.access !== "read";
        if (!target || !writable || !current.settings.persistScriptVariables) {
          remember(key, changes);
          return;
        }
        const applied = applyScriptVariables(target, changes);
        remember(key, applied.unsaved);
        if (!applied.changed) return;
        commitRef.current({
          ...current,
          environments: current.environments.map((item) =>
            item.id === key ? applied.environment : item,
          ),
        });
      },
      takeRelayed: (runId) => {
        const relayed = relayedRef.current.get(runId);
        relayedRef.current.delete(runId);
        return relayed;
      },
      preRequestFailure: () => contentRef.current.settings.preRequestFailure,
    };
  }, []);
  const plugin = useMemo(() => createScriptsPlugin(host), [host]);
  const customFetch = useMemo(
    () =>
      createProxyFetch({
        tlsVerify: () => tlsRef.current,
        context: () => ({
          workspaceId: summaryRef.current?.id ?? null,
          saveHistory: contentRef.current.settings.saveHistory,
          routes: contentRef.current.routes,
        }),
        onRelayed: (runId, relayed) => {
          const map = relayedRef.current;
          map.set(runId, relayed);
          if (map.size > MAX_RELAYED) {
            const oldest = map.keys().next().value;
            if (oldest) map.delete(oldest);
          }
        },
        onSettled: () => setHistoryKey((key) => key + 1),
      }),
    [],
  );

  const selectEnvironment = (id: string) => {
    const next = id || null;
    setEnvironmentId(next);
    if (summary) {
      if (next) localStorage.setItem(ENVIRONMENT_STORAGE + summary.id, next);
      else localStorage.removeItem(ENVIRONMENT_STORAGE + summary.id);
    }
  };

  const mergeEnvironments = (current: Environment[], incoming: Environment[]): Environment[] => {
    const taken = new Set(current.map((item) => item.name.toLowerCase()));
    const added = incoming.map((item) => {
      const unique = uniqueName(item.name, taken);
      taken.add(unique.toLowerCase());
      return { ...item, name: unique };
    });
    return [...current, ...added];
  };

  const handleImport = async (result: ImportResult) => {
    const base = summary ? contentRef.current : emptyContent();
    if (result.document && base.documents.length >= MAX_DOCUMENTS) {
      throw new Error(`A workspace can hold at most ${MAX_DOCUMENTS} documents.`);
    }
    const next: WorkspaceContent = {
      ...base,
      documents: result.document ? [...base.documents, result.document] : base.documents,
      environments: mergeEnvironments(base.environments, result.environments),
    };
    const problem = validateEnvironments(next.environments);
    if (problem) throw new Error(problem);
    setScalarStamp((stamp) => stamp + 1);

    if (!summary) {
      const created = await createWorkspace(result.document?.title ?? "My APIs", next);
      setWorkspaces((current) => [created.workspace, ...(current ?? [])]);
      applyLoaded(created.workspace, created.content, created.workspace.name);
      go({ workspace: created.workspace.id, doc: result.document?.id ?? null });
      return;
    }
    commit(next, 0);
    if (result.document) go({ doc: result.document.id });
    if (!environmentId && next.environments[0]) selectEnvironment(next.environments[0].id);
  };

  const refreshDocument = async () => {
    if (!activeDocument?.sourceUrl) return;
    setBusy(true);
    setNotice(null);
    try {
      const fresh = interpretSource(
        await downloadSource(activeDocument.sourceUrl),
        activeDocument.sourceUrl,
        activeDocument.title,
      );
      if (!fresh.document) throw new Error("The URL no longer returns an API document.");
      const updated = {
        ...activeDocument,
        title: fresh.document.title,
        source: fresh.document.source,
        scripts: { ...fresh.document.scripts, ...activeDocument.scripts },
      };
      commit(
        {
          ...contentRef.current,
          documents: contentRef.current.documents.map((doc) =>
            doc.id === activeDocument.id ? updated : doc,
          ),
        },
        0,
      );
      setNotice(`Reloaded ${updated.title} from ${activeDocument.sourceUrl}.`);
    } catch (error) {
      setNotice(message(error, "Could not reload the document."));
    } finally {
      setBusy(false);
    }
  };

  const removeDocument = () => {
    if (!activeDocument) return;
    const documents = contentRef.current.documents.filter((doc) => doc.id !== activeDocument.id);
    commit({ ...contentRef.current, documents }, 0);
    go({ doc: documents[0]?.id ?? null });
  };

  const saveEnvironments = async (next: Environment[]) => {
    if (!summary) return;
    if (canWrite) {
      commit({ ...contentRef.current, environments: next }, 0);
    } else {
      await saveWorkspaceSecrets(
        summary.id,
        next.flatMap((item) =>
          item.variables
            .filter((variable) => variable.secret)
            .map((variable) => ({
              environmentId: item.id,
              key: variable.key,
              value: variable.value,
            })),
        ),
      );
      contentRef.current = { ...contentRef.current, environments: next };
      setContent(contentRef.current);
    }
    setScalarStamp((stamp) => stamp + 1);
    if (environmentId && !next.some((item) => item.id === environmentId))
      selectEnvironment(next[0]?.id ?? "");
    if (!environmentId && next[0]) selectEnvironment(next[0].id);
  };

  const saveRequests = (routes: TunnelRoute[], settings: WorkspaceSettings) => {
    if (!canWrite) return;
    commit({ ...contentRef.current, routes, settings }, 0);
  };

  const updateScripts = (key: string, scripts: OperationScripts) => {
    if (!activeDocument || !canWrite) return;
    const nextScripts = { ...activeDocument.scripts };
    if (scripts.preRequest.trim() || scripts.postResponse.trim()) nextScripts[key] = scripts;
    else delete nextScripts[key];
    commit({
      ...contentRef.current,
      documents: contentRef.current.documents.map((doc) =>
        doc.id === activeDocument.id ? { ...doc, scripts: nextScripts } : doc,
      ),
    });
  };

  const keepMine = async () => {
    if (!summary) return;
    setBusy(true);
    try {
      const latest = await loadWorkspace(summary.id);
      revisionRef.current = latest.workspace.revision;
      dirtyRef.current = true;
      await saveNowRef.current();
    } catch (error) {
      setSaveError(message(error, "Could not save the workspace."));
      setSaveState("error");
    } finally {
      setBusy(false);
    }
  };

  const createNamed = async (workspaceName: string) => {
    const created = await createWorkspace(workspaceName, emptyContent());
    setWorkspaces((current) => [created.workspace, ...(current ?? [])]);
    applyLoaded(created.workspace, created.content, created.workspace.name);
    go({ workspace: created.workspace.id, doc: null });
  };

  const share = async (access: TeamAccess) => {
    if (!summary) return;
    const response = await shareWorkspace(summary.id, access);
    setSummary(response.workspace);
    updateListEntry(response.workspace);
  };

  const remove = async () => {
    if (!summary) return;
    await deleteWorkspace(summary.id);
    dirtyRef.current = false;
    const remaining = (workspaces ?? []).filter((item) => item.id !== summary.id);
    setWorkspaces(remaining);
    setSummary(null);
    summaryRef.current = null;
    setContent(emptyContent());
    go({ workspace: remaining[0]?.id ?? null, doc: null });
  };

  const handleSaveExample = useCallback(
    (entry: HistoryEntry, responseBody: unknown, contentType: string) => {
      if (!parsed.doc || !activeDocument || !canWrite) return;
      let matchedPath = "";
      try {
        const parsedUrl = new URL(entry.url);
        matchedPath = parsedUrl.pathname;
      } catch {
        // Relative or custom URL
      }

      const op = operations.find((o) => {
        if (o.method.toLowerCase() !== entry.method.toLowerCase()) return false;
        if (matchedPath && matchedPath.endsWith(o.path)) return true;
        return true;
      });

      const opPath = op?.path ?? matchedPath ?? "/";
      const exampleName = `Response ${entry.status ?? 200} (${new Date().toLocaleTimeString()})`;
      const updatedDoc = saveExampleResponse(
        parsed.doc,
        entry.method,
        opPath,
        entry.status ?? 200,
        exampleName,
        responseBody,
        contentType,
      );

      const updatedDocSource = JSON.stringify(updatedDoc, null, 2);
      const updatedDocs = contentRef.current.documents.map((doc) =>
        doc.id === activeDocument.id ? { ...doc, source: updatedDocSource } : doc,
      );
      commit({ ...contentRef.current, documents: updatedDocs }, 0);
      setNotice(`Saved example response to ${op?.summary || opPath}.`);
    },
    [parsed.doc, activeDocument, canWrite, operations, commit],
  );

  const handleReplayRequest = useCallback(
    (entry: HistoryEntry, detail: HistoryDetail) => {
      let bodyText = "";
      if (detail.requestBodyBase64) {
        try {
          bodyText = new TextDecoder("utf-8").decode(base64ToBytes(detail.requestBodyBase64));
        } catch {
          bodyText = "";
        }
      }
      let bodyType: WorkbenchRequest["bodyType"] = "none";
      if (bodyText.trim()) {
        try {
          JSON.parse(bodyText);
          bodyType = "json";
        } catch {
          bodyType = "text";
        }
      }

      const headers = (detail.requestHeaders || []).map((h, i) => ({
        id: `h-replay-${i}-${Date.now()}`,
        name: h.name,
        value: h.value,
        enabled: true,
      }));

      let params: WorkbenchRequest["params"] = [];
      try {
        const dummyOrigin = "http://localhost";
        const parsedUrl = new URL(
          entry.url.startsWith("http")
            ? entry.url
            : `${dummyOrigin}${entry.url.startsWith("/") ? "" : "/"}${entry.url}`,
        );
        params = Array.from(parsedUrl.searchParams.entries()).map(([k, v], i) => ({
          id: `p-replay-${i}-${Date.now()}`,
          key: k,
          value: v,
          description: "",
          enabled: true,
        }));
      } catch {
        params = [];
      }

      const opScripts = entry.operationKey
        ? activeDocument?.scripts[entry.operationKey]
        : undefined;

      const request: WorkbenchRequest = {
        id: `replay-${entry.id || Date.now()}`,
        title: entry.label || `${entry.method} (Replay)`,
        method: entry.method,
        url: entry.url,
        params,
        headers,
        auth: {
          type: "none",
          bearerToken: "",
          basicUser: "",
          basicPass: "",
          apiKeyName: "",
          apiKeyValue: "",
          apiKeyIn: "header",
        },
        bodyType,
        bodyContent: bodyText,
        formParams: [],
        preRequestScript: opScripts?.preRequest ?? "",
        postResponseScript: opScripts?.postResponse ?? "",
        operationKey: entry.operationKey ?? undefined,
        selectedRoute: entry.tunnelTargetId ?? "default",
        isDirty: false,
      };

      setStudioMode("workbench");
      setExternalWorkbenchRequest(request);
      setNotice(`Loaded ${entry.method} ${entry.url} in Workbench.`);
    },
    [activeDocument],
  );

  const handleCreateCollection = useCallback(
    async (collectionTitle: string, description?: string) => {
      if (!canWrite) return;
      const cleanTitle = collectionTitle.trim() || "New Collection";
      const docId = `doc-${Date.now()}`;
      const initialOpenApi = {
        openapi: "3.1.0",
        info: {
          title: cleanTitle,
          version: "1.0.0",
          description: description?.trim() || undefined,
        },
        paths: {},
      };
      const newDoc: WorkspaceDocument = {
        id: docId,
        title: cleanTitle,
        source: JSON.stringify(initialOpenApi, null, 2),
        sourceUrl: null,
        scripts: {},
      };
      const base = summary ? contentRef.current : emptyContent();
      const next: WorkspaceContent = {
        ...base,
        documents: [...base.documents, newDoc],
      };
      if (!summary) {
        const created = await createWorkspace(cleanTitle, next);
        setWorkspaces((current) => [created.workspace, ...(current ?? [])]);
        applyLoaded(created.workspace, created.content, created.workspace.name);
        go({ workspace: created.workspace.id, doc: newDoc.id });
        return;
      }
      commit(next, 0);
      go({ doc: newDoc.id });
      setNotice(`Created collection "${cleanTitle}".`);
    },
    [canWrite, summary, commit, applyLoaded, go],
  );

  const handleRenameCollection = useCallback(
    (newTitle: string) => {
      if (!canWrite || !activeDocument || !newTitle.trim()) return;
      const cleanTitle = newTitle.trim();
      let parsedDocObj: any = null;
      try {
        parsedDocObj = activeDocument.source ? JSON.parse(activeDocument.source) : null;
      } catch {
        parsedDocObj = null;
      }
      if (parsedDocObj && isRecord(parsedDocObj.info)) {
        (parsedDocObj.info as Record<string, unknown>).title = cleanTitle;
      }
      const updatedDoc: WorkspaceDocument = {
        ...activeDocument,
        title: cleanTitle,
        source: parsedDocObj ? JSON.stringify(parsedDocObj, null, 2) : activeDocument.source,
      };
      const updatedDocs = contentRef.current.documents.map((d) =>
        d.id === activeDocument.id ? updatedDoc : d,
      );
      commit({ ...contentRef.current, documents: updatedDocs }, 0);
      setNotice(`Renamed collection to "${cleanTitle}".`);
    },
    [canWrite, activeDocument, commit],
  );

  const handleRenameOperation = useCallback(
    (opKey: string, newTitle: string) => {
      if (!canWrite || !activeDocument || !newTitle.trim()) return;
      let parsedDocObj: any = null;
      try {
        parsedDocObj = activeDocument.source ? JSON.parse(activeDocument.source) : null;
      } catch {
        return;
      }
      if (!parsedDocObj || !isRecord(parsedDocObj.paths)) return;
      const [m, ...pathParts] = opKey.split(" ");
      const p = pathParts.join(" ");
      if (m && p && isRecord(parsedDocObj.paths[p])) {
        const item = parsedDocObj.paths[p] as Record<string, unknown>;
        const op = item[m.toLowerCase()];
        if (isRecord(op)) {
          op.summary = newTitle.trim();
        }
      }
      const updatedDocs = contentRef.current.documents.map((d) =>
        d.id === activeDocument.id ? { ...d, source: JSON.stringify(parsedDocObj, null, 2) } : d,
      );
      commit({ ...contentRef.current, documents: updatedDocs }, 0);
      setNotice(`Renamed endpoint to "${newTitle.trim()}".`);
    },
    [activeDocument, canWrite, commit],
  );

  const handleDeleteOperation = useCallback(
    (opKey: string) => {
      if (!canWrite || !activeDocument) return;
      let parsedDocObj: any = null;
      try {
        parsedDocObj = activeDocument.source ? JSON.parse(activeDocument.source) : null;
      } catch {
        return;
      }
      if (!parsedDocObj || !isRecord(parsedDocObj.paths)) return;
      const [m, ...pathParts] = opKey.split(" ");
      const p = pathParts.join(" ");
      if (m && p && isRecord(parsedDocObj.paths[p])) {
        const item = parsedDocObj.paths[p] as Record<string, unknown>;
        delete item[m.toLowerCase()];
        if (Object.keys(item).length === 0) {
          delete parsedDocObj.paths[p];
        }
      }
      const nextScripts = { ...activeDocument.scripts };
      delete nextScripts[opKey];
      const updatedDocs = contentRef.current.documents.map((d) =>
        d.id === activeDocument.id
          ? { ...d, source: JSON.stringify(parsedDocObj, null, 2), scripts: nextScripts }
          : d,
      );
      commit({ ...contentRef.current, documents: updatedDocs }, 0);
      setNotice(`Removed ${opKey.toUpperCase()} from ${activeDocument.title}.`);
    },
    [activeDocument, canWrite, commit],
  );

  const handleSaveOperation = useCallback(
    (key: string, request: WorkbenchRequest): string | null => {
      if (!canWrite) return null;
      let targetDoc = activeDocument;
      if (!targetDoc) {
        if (contentRef.current.documents.length > 0) {
          targetDoc = contentRef.current.documents[0] ?? null;
        } else {
          const newDocId = `doc-${Date.now()}`;
          const initialOpenApi = {
            openapi: "3.1.0",
            info: { title: "API Collection", version: "1.0.0" },
            paths: {},
          };
          targetDoc = {
            id: newDocId,
            title: "API Collection",
            source: JSON.stringify(initialOpenApi, null, 2),
            sourceUrl: null,
            scripts: {},
          };
          contentRef.current.documents = [targetDoc];
        }
      }
      if (!targetDoc) return null;

      let parsedDocObj: any = null;
      try {
        parsedDocObj = targetDoc.source ? JSON.parse(targetDoc.source) : null;
      } catch {
        parsedDocObj = null;
      }
      if (!parsedDocObj) {
        parsedDocObj = {
          openapi: "3.1.0",
          info: { title: targetDoc.title, version: "1.0.0" },
          paths: {},
        };
      }

      if (!isRecord(parsedDocObj.paths)) parsedDocObj.paths = {};
      const paths = parsedDocObj.paths as Record<string, unknown>;

      let pathStr = request.url.trim();
      let detectedOrigin: string | null = null;
      try {
        if (/^https?:\/\//i.test(pathStr)) {
          const parsedUrl = new URL(pathStr);
          detectedOrigin = parsedUrl.origin;
          pathStr = parsedUrl.pathname || "/";
        }
      } catch {
        // relative
      }

      pathStr = pathStr.replace(/^\{\{[^}]+\}\}/i, "");
      if (detectedOrigin) {
        if (!Array.isArray(parsedDocObj.servers)) {
          parsedDocObj.servers = [{ url: detectedOrigin }];
        } else if (!parsedDocObj.servers.some((s: any) => s && s.url === detectedOrigin)) {
          parsedDocObj.servers.push({ url: detectedOrigin });
        }
      }
      pathStr = pathStr.split("?")[0] || "/";
      if (!pathStr.startsWith("/")) {
        pathStr = "/" + pathStr;
      }

      if (!isRecord(paths[pathStr])) paths[pathStr] = {};
      const pathItem = paths[pathStr] as Record<string, unknown>;
      const m = request.method.toLowerCase();
      const canonicalOpKey = operationKey(m, pathStr);
      const opKey = key ? key.toLowerCase() : canonicalOpKey;

      const operationDef: Record<string, unknown> = {
        summary: request.title || `${request.method.toUpperCase()} ${pathStr}`,
        parameters: request.params
          .filter((p) => p.enabled && p.key)
          .map((p) => ({
            name: p.key,
            in: "query",
            schema: { type: "string" },
            description: p.description,
          })),
        ...(request.bodyType !== "none" && request.bodyContent.trim()
          ? {
              requestBody: {
                content: {
                  "application/json": {
                    schema: { type: "object" },
                    example: request.bodyContent,
                  },
                },
              },
            }
          : {}),
      };

      if (request.preRequestScript.trim()) {
        operationDef["x-pre-request"] = request.preRequestScript;
      }
      if (request.postResponseScript.trim()) {
        operationDef["x-post-response"] = request.postResponseScript;
      }

      pathItem[m] = operationDef;

      const nextScripts = { ...targetDoc.scripts };
      if (key && key !== canonicalOpKey && nextScripts[key]) {
        delete nextScripts[key];
      }
      if (request.preRequestScript.trim() || request.postResponseScript.trim()) {
        nextScripts[canonicalOpKey] = {
          preRequest: request.preRequestScript,
          postResponse: request.postResponseScript,
        };
      } else {
        delete nextScripts[canonicalOpKey];
      }

      const updatedDocs = contentRef.current.documents.map((d) =>
        d.id === targetDoc.id
          ? { ...d, source: JSON.stringify(parsedDocObj, null, 2), scripts: nextScripts }
          : d,
      );

      commit(
        {
          ...contentRef.current,
          documents: updatedDocs,
        },
        0,
      );
      setNotice(`Saved ${request.method.toUpperCase()} ${pathStr} to ${targetDoc.title}.`);
      return canonicalOpKey;
    },
    [activeDocument, canWrite, commit],
  );

  const exportPostman = useCallback(() => {
    if (!parsed.doc || !activeDocument) return;
    const collectionObj = exportPostmanCollection(parsed.doc, activeDocument.scripts);
    const postmanJson = JSON.stringify(collectionObj, null, 2);
    const blob = new Blob([postmanJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement("a");
    link.href = url;
    const slug = activeDocument.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    link.download = `${slug || "collection"}.postman_collection.json`;
    link.click();
    URL.revokeObjectURL(url);
  }, [parsed.doc, activeDocument]);

  const toggleTls = () => {
    setTlsVerify((current) => {
      localStorage.setItem(TLS_STORAGE, String(!current));
      return !current;
    });
  };

  const mine = (workspaces ?? []).filter((item) => item.access === "owner");
  const shared = (workspaces ?? []).filter((item) => item.access !== "owner");
  const failedRuns = runs.filter((run) => !run.output.ok).length;

  const status =
    summary === null
      ? null
      : summary.access === "read"
        ? "View only"
        : {
            saved: "Saved",
            dirty: "Unsaved changes",
            saving: "Saving…",
            error: "Not saved",
            conflict: "Conflict",
          }[saveState];

  let main: ReactNode;
  if (listError) {
    main = (
      <Centered>
        <ErrorText>{listError}</ErrorText>
        <button
          type="button"
          onClick={() => void refreshList()}
          className={`${secondaryButton} mt-12`}
        >
          Retry
        </button>
      </Centered>
    );
  } else if (workspaces === null || loading) {
    main = (
      <Centered>
        <p className="text-caption text-secondary">Loading…</p>
      </Centered>
    );
  } else if (workspaces.length === 0) {
    main = (
      <Centered>
        <h1 className="text-label-strong text-primary">API Studio</h1>
        <p className="mt-6 max-w-440 text-center text-caption text-secondary">
          Browse API documentation, send requests through the Tester proxy, script and test them,
          and export load tests. Import an OpenAPI document or a Postman collection to start.
        </p>
        <div className="mt-16 flex gap-8">
          <button type="button" onClick={() => setDialog("import")} className={primaryButton}>
            <FileUp aria-hidden="true" className="size-14" />
            Import an API
          </button>
          <button
            type="button"
            onClick={() => setDialog("workspace-new")}
            className={secondaryButton}
          >
            <Plus aria-hidden="true" className="size-14" />
            Empty workspace
          </button>
        </div>
      </Centered>
    );
  } else if (loadError) {
    main = (
      <Centered>
        <ErrorText>{loadError}</ErrorText>
        <button
          type="button"
          onClick={() => workspaceId && void load(workspaceId)}
          className={`${secondaryButton} mt-12`}
        >
          Retry
        </button>
      </Centered>
    );
  } else if (studioMode === "workbench") {
    main = (
      <Workbench
        key={`${summary?.id}:${activeDocument?.id ?? "none"}:${environmentKey}`}
        document={parsed.doc}
        operations={operations}
        scripts={activeDocument?.scripts ?? {}}
        environment={environment}
        sessionOverrides={session[environmentKey] ?? {}}
        customFetch={customFetch}
        onSaveOperation={handleSaveOperation}
        onVariablesChanged={host.variablesChanged}
        canWrite={canWrite}
        userTargets={userTargets}
        tunnels={tunnels}
        routes={content.routes}
        collectionTitle={activeDocument?.title}
        onOpenCreateCollection={() => setDialog("collection-new")}
        onOpenRenameCollection={() => setDialog("collection-rename")}
        onRenameOperation={handleRenameOperation}
        onDeleteOperation={handleDeleteOperation}
        externalRequest={externalWorkbenchRequest}
        onClearExternalRequest={() => setExternalWorkbenchRequest(null)}
      />
    );
  } else if (!activeDocument) {
    main = (
      <Centered>
        <p className="text-label-strong text-primary">No documents yet</p>
        <p className="mt-6 text-caption text-secondary">
          Import an OpenAPI or Swagger document, or a Postman collection.
        </p>
        <button
          type="button"
          disabled={!canWrite}
          onClick={() => setDialog("import")}
          className={`${primaryButton} mt-16`}
        >
          <FileUp aria-hidden="true" className="size-14" />
          Import
        </button>
      </Centered>
    );
  } else if (parsed.error || !scalarDocument) {
    main = (
      <Centered>
        <ErrorText>{parsed.error ?? "The document could not be read."}</ErrorText>
      </Centered>
    );
  } else {
    main = (
      <ScalarReference
        key={`${summary?.id}:${activeDocument.id}:${environmentKey}:${environment?.name ?? ""}`}
        content={scalarDocument}
        dark={dark}
        customFetch={customFetch}
        plugin={plugin}
      />
    );
  }

  return (
    <AppLayout activeTeamId={teamId} flush wide>
      <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-canvas">
        <div className="flex h-48 shrink-0 items-center gap-6 overflow-x-auto border-b border-line px-12">
          <select
            aria-label="Workspace"
            value={summary?.id ?? ""}
            disabled={!workspaces?.length}
            onChange={(event) => go({ workspace: event.target.value, doc: null })}
            className={selectClass}
          >
            {!summary && <option value="">No workspace</option>}
            {mine.length > 0 && (
              <optgroup label="My workspaces">
                {mine.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </optgroup>
            )}
            {shared.length > 0 && (
              <optgroup label="Shared with my team">
                {shared.map((item) => (
                  <option
                    key={item.id}
                    value={item.id}
                  >{`${item.name} — ${item.owner.fullName}`}</option>
                ))}
              </optgroup>
            )}
          </select>
          {summary && (
            <Badge
              variant={
                summary.access === "owner" ? "good" : summary.access === "write" ? "info" : "warn"
              }
              className="text-[10px] font-bold uppercase tracking-wider"
              title={`Your role: ${summary.access}`}
            >
              {summary.access === "owner"
                ? "Owner"
                : summary.access === "write"
                  ? "Editor"
                  : "Viewer"}
            </Badge>
          )}
          <button
            type="button"
            aria-label="Workspace settings"
            title="Workspace settings"
            disabled={!summary}
            onClick={() => setDialog("workspace-settings")}
            className={quietButton}
          >
            <Settings2 aria-hidden="true" className="size-14" />
          </button>
          <button
            type="button"
            aria-label="New workspace"
            title="New workspace"
            onClick={() => setDialog("workspace-new")}
            className={quietButton}
          >
            <Plus aria-hidden="true" className="size-14" />
          </button>

          <span aria-hidden="true" className="mx-4 h-20 w-1 shrink-0 bg-line" />

          {/* Collection Selector & Management */}
          <div className="flex items-center gap-4">
            <select
              aria-label="Collection"
              value={activeDocument?.id ?? ""}
              disabled={content.documents.length === 0}
              onChange={(event) => go({ doc: event.target.value })}
              className={selectClass}
            >
              {content.documents.length === 0 && <option value="">No collections</option>}
              {content.documents.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!canWrite}
              onClick={() => setDialog("collection-new")}
              className={quietButton}
              title="Create new collection"
            >
              <FolderPlus aria-hidden="true" className="size-14 text-emerald-500" />
              <span className="hidden sm:inline text-caption font-medium">New</span>
            </button>
            {activeDocument && (
              <button
                type="button"
                disabled={!canWrite}
                onClick={() => setDialog("collection-rename")}
                className={quietButton}
                title="Rename current collection"
              >
                <Pencil aria-hidden="true" className="size-14" />
              </button>
            )}
            <button
              type="button"
              disabled={(summary !== null && !canWrite) || workspaces === null}
              onClick={() => setDialog("import")}
              className={quietButton}
              title="Import OpenAPI or Postman"
            >
              <FileUp aria-hidden="true" className="size-14" />
              Import
            </button>
            {activeDocument?.sourceUrl && (
              <button
                type="button"
                aria-label="Reload from source URL"
                title={`Reload from ${activeDocument.sourceUrl}`}
                disabled={!canWrite || busy}
                onClick={() => void refreshDocument()}
                className={quietButton}
              >
                <RefreshCw aria-hidden="true" className="size-14" />
              </button>
            )}
            {activeDocument && (
              <button
                type="button"
                aria-label="Remove collection"
                title="Remove collection"
                disabled={!canWrite}
                onClick={() => setDialog("remove-document")}
                className={quietButton}
              >
                <Trash2 aria-hidden="true" className="size-14" />
              </button>
            )}
          </div>

          <span aria-hidden="true" className="mx-4 h-20 w-1 shrink-0 bg-line" />

          <div className="flex items-center rounded-control border border-line bg-field p-2 text-caption">
            <button
              type="button"
              onClick={() => setStudioMode("workbench")}
              className={`flex items-center gap-4 rounded px-8 py-2 font-medium ${
                studioMode === "workbench"
                  ? "bg-subtle text-primary shadow-xs"
                  : "text-secondary hover:text-primary"
              }`}
            >
              <Terminal aria-hidden="true" className="size-14" />
              Workbench
            </button>
            <button
              type="button"
              disabled={!activeDocument}
              onClick={() => setStudioMode("reference")}
              className={`flex items-center gap-4 rounded px-8 py-2 font-medium ${
                studioMode === "reference"
                  ? "bg-subtle text-primary shadow-xs"
                  : "text-secondary hover:text-primary"
              }`}
            >
              <BookOpen aria-hidden="true" className="size-14" />
              Docs
            </button>
          </div>

          <span className="flex-1" />

          <select
            aria-label="Environment"
            value={environment?.id ?? ""}
            disabled={!summary}
            onChange={(event) => selectEnvironment(event.target.value)}
            className={selectClass}
          >
            <option value="">No environment</option>
            {content.environments.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!summary}
            onClick={() => setDialog("environments")}
            className={quietButton}
          >
            <SlidersHorizontal aria-hidden="true" className="size-14" />
            Environments
          </button>
          <button
            type="button"
            aria-pressed={tlsVerify}
            title={
              tlsVerify ? "TLS certificates are verified" : "TLS certificate verification is off"
            }
            onClick={toggleTls}
            className={`${quietButton} ${tlsVerify ? "" : "text-error"}`}
          >
            {tlsVerify ? (
              <ShieldCheck aria-hidden="true" className="size-14" />
            ) : (
              <ShieldOff aria-hidden="true" className="size-14" />
            )}
            {tlsVerify ? "TLS verify" : "TLS unverified"}
          </button>
          <button
            type="button"
            disabled={!summary}
            onClick={() => setDialog("requests")}
            className={quietButton}
            title="Tunnel routes, history and script settings"
          >
            <Waypoints aria-hidden="true" className="size-14" />
            Requests
            {content.routes.length > 0 && (
              <span className="text-secondary">({content.routes.length})</span>
            )}
          </button>
          <button
            type="button"
            aria-pressed={panel === "scripts"}
            disabled={!activeDocument}
            onClick={() => setPanel((open) => (open === "scripts" ? null : "scripts"))}
            className={quietButton}
          >
            <CodeXml aria-hidden="true" className="size-14" />
            Scripts
            {failedRuns > 0 && <span className="text-error">({failedRuns})</span>}
          </button>
          <button
            type="button"
            aria-pressed={panel === "history"}
            disabled={!summary}
            onClick={() => setPanel((open) => (open === "history" ? null : "history"))}
            className={quietButton}
          >
            <History aria-hidden="true" className="size-14" />
            History
          </button>
          <button
            type="button"
            disabled={!parsed.doc && operations.length === 0}
            onClick={() => setDialog("runner")}
            className={quietButton}
            title="Collection Runner (run requests for N iterations)"
          >
            <PlayCircle aria-hidden="true" className="size-14 text-emerald-500" />
            Runner
          </button>
          <button
            type="button"
            disabled={!parsed.doc}
            onClick={() => setDialog("k6")}
            className={quietButton}
          >
            <Gauge aria-hidden="true" className="size-14" />
            k6
          </button>
          <button
            type="button"
            disabled={!parsed.doc || !activeDocument}
            onClick={exportPostman}
            className={quietButton}
            title="Export Postman collection (v2.1)"
          >
            <Download aria-hidden="true" className="size-14" />
            Postman
          </button>
          {status && (
            <span
              role="status"
              className={`shrink-0 pl-6 text-caption ${saveState === "error" || saveState === "conflict" ? "text-error" : "text-secondary"}`}
            >
              {status}
            </span>
          )}
          {saveState === "error" && canWrite && (
            <button type="button" onClick={() => scheduleSave(0)} className={quietButton}>
              Retry
            </button>
          )}
        </div>

        {saveState === "conflict" && (
          <div
            role="alert"
            className="flex shrink-0 items-center gap-12 border-b border-line bg-subtle px-12 py-8 text-caption text-primary"
          >
            <span className="flex-1">
              Someone else saved this workspace while you were editing.
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => summary && void load(summary.id)}
              className={secondaryButton}
            >
              Reload theirs
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void keepMine()}
              className={primaryButton}
            >
              Keep mine
            </button>
          </div>
        )}
        {saveError && saveState === "error" && (
          <div
            role="alert"
            className="shrink-0 border-b border-line px-12 py-6 text-caption text-error"
          >
            {saveError}
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="flex shrink-0 items-center gap-12 border-b border-line px-12 py-6 text-caption text-secondary"
          >
            <span className="flex-1">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-secondary hover:text-primary"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="flex min-h-0 flex-1">
          <main className="min-h-0 min-w-0 flex-1">
            <ErrorBoundary fallbackTitle="API Studio / Workbench Error">{main}</ErrorBoundary>
          </main>
          {panel === "scripts" && activeDocument && (
            <aside
              aria-label="Scripts"
              className="flex w-440 shrink-0 flex-col border-l border-line"
            >
              <ScriptsPanel
                operations={operations}
                scripts={activeDocument.scripts}
                selectedKey={scriptKey}
                onSelect={setScriptKey}
                onChange={updateScripts}
                readOnly={!canWrite}
                runs={runs}
                onClearRuns={() => setRuns([])}
              />
            </aside>
          )}
          {panel === "history" && summary && (
            <aside
              aria-label="History"
              className="flex w-440 shrink-0 flex-col border-l border-line"
            >
              <HistoryPanel
                workspaceId={summary.id}
                operations={operations}
                refreshKey={historyKey}
                saveHistory={content.settings.saveHistory}
                targetName={(id) => targetNames[id] ?? "a tunnel target"}
                onSaveExample={handleSaveExample}
                onReplayRequest={handleReplayRequest}
              />
            </aside>
          )}
        </div>
      </div>

      <ImportDialog
        isOpen={dialog === "import"}
        onOpenChange={(open) => setDialog(open ? "import" : null)}
        onImport={handleImport}
      />
      <EnvironmentsDialog
        isOpen={dialog === "environments"}
        onOpenChange={(open) => setDialog(open ? "environments" : null)}
        environments={content.environments}
        canEdit={canWrite}
        activeId={environment?.id ?? null}
        sessionValues={session}
        onClearSession={(id) => setSession((current) => ({ ...current, [id]: {} }))}
        onSave={saveEnvironments}
      />
      <RequestsDialog
        isOpen={dialog === "requests"}
        onOpenChange={(open) => setDialog(open ? "requests" : null)}
        routes={content.routes}
        settings={content.settings}
        canEdit={canWrite}
        suggestedOrigins={suggestedOrigins}
        onSave={saveRequests}
      />
      <RunnerDialog
        isOpen={dialog === "runner"}
        onOpenChange={(open) => setDialog(open ? "runner" : null)}
        document={parsed.doc}
        operations={operations}
        scripts={activeDocument?.scripts ?? {}}
        environment={environment}
        sessionOverrides={session[environmentKey] ?? {}}
        customFetch={customFetch}
        onVariablesChanged={host.variablesChanged}
        userTargets={userTargets}
        tunnels={tunnels}
        routes={content.routes}
      />
      <K6Dialog
        isOpen={dialog === "k6"}
        onOpenChange={(open) => setDialog(open ? "k6" : null)}
        document={parsed.doc}
        title={activeDocument?.title ?? "api"}
        operations={operations}
        environment={environment}
        scripts={activeDocument?.scripts}
      />
      <WorkspaceDialog
        isOpen={dialog === "workspace-new" || dialog === "workspace-settings"}
        onOpenChange={(open) => setDialog(open ? dialog : null)}
        workspace={dialog === "workspace-settings" ? summary : null}
        name={name}
        onCreate={createNamed}
        onRename={rename}
        onShare={share}
        onDelete={remove}
      />
      <StudioDialog
        isOpen={dialog === "collection-new"}
        onOpenChange={(open) => setDialog(open ? "collection-new" : null)}
        title="New API Collection"
        description="Create a new OpenAPI 3.1 collection to organize your requests, scripts, and tests."
      >
        {(close) => (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const name = (form.elements.namedItem("colName") as HTMLInputElement)?.value;
              const desc = (form.elements.namedItem("colDesc") as HTMLTextAreaElement)?.value;
              if (name && name.trim()) {
                void handleCreateCollection(name.trim(), desc?.trim());
                close();
              }
            }}
            className="flex flex-col gap-12"
          >
            <div>
              <label className="text-caption font-semibold text-secondary">Collection Name</label>
              <input
                name="colName"
                type="text"
                required
                placeholder="e.g. Payment Service API"
                autoFocus
                className={`${fieldClass} mt-4`}
              />
            </div>
            <div>
              <label className="text-caption font-semibold text-secondary">
                Description (Optional)
              </label>
              <textarea
                name="colDesc"
                rows={2}
                placeholder="Brief description of the endpoints in this collection"
                className={`${fieldClass} mt-4 h-auto py-8 font-sans`}
              />
            </div>
            <div className="mt-8 flex justify-end gap-8">
              <button type="button" onClick={close} className={secondaryButton}>
                Cancel
              </button>
              <button type="submit" className={primaryButton}>
                Create Collection
              </button>
            </div>
          </form>
        )}
      </StudioDialog>

      <StudioDialog
        isOpen={dialog === "collection-rename"}
        onOpenChange={(open) => setDialog(open ? "collection-rename" : null)}
        title="Rename Collection"
        description="Change the title of this collection."
      >
        {(close) => (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const name = (form.elements.namedItem("colNewName") as HTMLInputElement)?.value;
              if (name && name.trim()) {
                handleRenameCollection(name.trim());
                close();
              }
            }}
            className="flex flex-col gap-12"
          >
            <div>
              <label className="text-caption font-semibold text-secondary">Collection Name</label>
              <input
                name="colNewName"
                type="text"
                required
                defaultValue={activeDocument?.title ?? ""}
                autoFocus
                className={`${fieldClass} mt-4`}
              />
            </div>
            <div className="mt-8 flex justify-end gap-8">
              <button type="button" onClick={close} className={secondaryButton}>
                Cancel
              </button>
              <button type="submit" className={primaryButton}>
                Save Title
              </button>
            </div>
          </form>
        )}
      </StudioDialog>

      <StudioDialog
        isOpen={dialog === "remove-document"}
        onOpenChange={(open) => setDialog(open ? "remove-document" : null)}
        title="Remove document"
        description={`Remove “${activeDocument?.title ?? ""}” and its scripts from this workspace${summary?.teamAccess !== "none" ? " for everyone on the team" : ""}?`}
      >
        {(close) => (
          <div className="flex justify-end gap-8">
            <button type="button" onClick={close} className={secondaryButton}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                removeDocument();
                close();
              }}
              className={dangerButton}
            >
              Remove
            </button>
          </div>
        )}
      </StudioDialog>
    </AppLayout>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center p-24">{children}</div>;
}
