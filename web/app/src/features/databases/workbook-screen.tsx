import { FontSettingsButton } from "@/components/font-settings-dialog";
import { useFontSettings } from "@/lib/font-settings";
import { copyToClipboard } from "./copy-formatters";
import "./monaco-setup";
import Editor, { type OnMount } from "@monaco-editor/react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  FileCode2,
  Pencil,
  Plus,
  X,
  Zap,
} from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { toast } from "sonner";
import { ApiError, del, get, post } from "@/api/client";
import { useServerChanges } from "@/api/live-sync";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { apiErrorState, getSessionResetGeneration, registerSessionResetHandler } from "@/features/auth";
import { GEIST_MONO_STACK, GEIST_SANS_STACK } from "@/lib/fonts";
import { useDarkMode } from "@/lib/use-dark-mode";
import { cn } from "@/lib/utils";
import { AppLayout } from "@/shell/app-layout";
import { AnalyticsPane } from "./analytics-pane";
import {
  type ConnectionEngine,
  type ConnectionQueryResult,
  connectionsApi,
  type PrivateWorkbookDatabase,
  type PrivateWorkbookDatabasesResponse,
  type StorageQuotaInfo,
  type WorkbookConnection,
  type WorkbookQueryResult,
  type WorkbookScript,
  type WorkbookTable,
} from "./api";
import { CellToolbar } from "./cell-toolbar";
import { CommonConnectionDialog } from "./common-connection-dialog";
import { CouchbaseConnectionDialog } from "./couchbase-connection-dialog";
import { DropzoneDialog } from "./ephemeral/dropzone-dialog";
import { ephemeralStore } from "./ephemeral/ephemeral-store";
import { EXAMPLE_SEED_SQL } from "./example-seed-sql";
import { MariadbConnectionDialog } from "./mariadb-connection-dialog";
import { monaco } from "./monaco-setup";
import { MssqlConnectionDialog } from "./mssql-connection-dialog";
import { MysqlConnectionDialog } from "./mysql-connection-dialog";
import { OracleConnectionDialog } from "./oracle-connection-dialog";
import { PostgresConnectionDialog } from "./postgres-connection-dialog";
import { type DatabaseCreateKind, PrivateDatabaseDialog } from "./private-database-dialog";
import { getStoredRowLimit, setStoredRowLimit } from "./row-limit-selector";
import {
  registerConnectionEngine,
  registerCouchbaseConnectionIds,
  type SqlDialect,
  setActiveSqlDatabase,
  setActiveSqlDialect,
} from "./sql-autocomplete";
import { formatSqlQuery } from "./sql-formatter-service";
import { getMonacoLanguageForDialect } from "./sql-monarch-dialects";
import { UserStorageDialog } from "./user-storage-dialog";
import { WorkbookExplorer } from "./workbook-explorer";
import { WorkbookResultsPanel } from "./workbook-results-panel";
import "./workbook-scroll.css";

interface HeavyQueryInfo {
  isHeavy: boolean;
  estimatedRows?: number;
  reason?: string;
  suggestedSql?: string;
}

function detectHeavyQuery(sql: string): HeavyQueryInfo {
  const cteMatch = sql.match(/WITH\s+RECURSIVE\s+[\s\S]*?WHERE\s+n\s*<\s*(\d+)/i);
  if (cteMatch?.[1]) {
    const count = parseInt(cteMatch[1], 10);
    if (count > 50000) {
      return {
        isHeavy: true,
        estimatedRows: count,
        reason: `Recursive CTE generating ${count.toLocaleString()} rows with complex nested JSON and UUID functions.`,
        suggestedSql: sql.replace(/(WHERE\s+n\s*<\s*)\d+/i, "$110000"),
      };
    }
  }

  const gsMatch = sql.match(/generate_series\s*\(\s*\d+\s*,\s*(\d+)/i);
  if (gsMatch?.[1]) {
    const count = parseInt(gsMatch[1], 10);
    if (count > 100000) {
      return {
        isHeavy: true,
        estimatedRows: count,
        reason: `generate_series() generating ${count.toLocaleString()} rows.`,
        suggestedSql: sql.replace(/(generate_series\s*\(\s*\d+\s*,\s*)\d+/i, "$110000"),
      };
    }
  }

  return { isHeavy: false };
}

const DEFAULT_SQL = `-- Start with a simple query and build from here.
SELECT 1;`;

function quoteSqlIdent(name: string | WorkbookTable | unknown): string {
  if (!name) return '""';
  if (typeof name === "string") {
    return `"${name.replace(/"/g, '""')}"`;
  }
  if (typeof name === "object" && name !== null) {
    const table = name as WorkbookTable;
    if (table.qualifiedName) return table.qualifiedName;
    if (typeof table.name === "string") {
      return `"${table.name.replace(/"/g, '""')}"`;
    }
  }
  return `"${String(name).replace(/"/g, '""')}"`;
}

function extractStatementAtOffset(sql: string, offset: number): string {
  const statements: { text: string; start: number; end: number }[] = [];
  let currentStart = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inLineComment = false;
  let inBlockComment = false;

  const n = sql.length;
  for (let i = 0; i < n; i++) {
    const c = sql[i];
    const nextC = i + 1 < n ? sql[i + 1] : "";

    if (inLineComment) {
      if (c === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (c === "*" && nextC === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (!inSingleQuote && !inDoubleQuote) {
      if (c === "-" && nextC === "-") {
        inLineComment = true;
        i++;
        continue;
      }
      if (c === "/" && nextC === "*") {
        inBlockComment = true;
        i++;
        continue;
      }
    }

    if (c === "'" && !inDoubleQuote) {
      if (inSingleQuote && nextC === "'") {
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      continue;
    }

    if (c === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
      continue;
    }

    if (c === ";" && !inSingleQuote && !inDoubleQuote) {
      const raw = sql.slice(currentStart, i + 1);
      const trimmed = raw.trim();
      if (trimmed) {
        statements.push({ text: trimmed, start: currentStart, end: i + 1 });
      }
      currentStart = i + 1;
    }
  }

  if (currentStart < n) {
    const raw = sql.slice(currentStart);
    const trimmed = raw.trim();
    if (trimmed) {
      statements.push({ text: trimmed, start: currentStart, end: n });
    }
  }

  if (statements.length === 0) return sql;

  for (const stmt of statements) {
    if (offset >= stmt.start && offset <= stmt.end) {
      return stmt.text;
    }
  }

  return statements[statements.length - 1]?.text || sql;
}

export interface SqlEditorHandle {
  getValue: () => string;
  setValue: (value: string) => void;
  insertText: (text: string) => void;
  getSelectionText: () => string;
  getCurrentStatementOrSelection: () => string;
  formatSql: () => void;
  focus: () => void;
}

interface SqlMonacoEditorProps {
  value: string;
  dialect?: SqlDialect | string | null;
  onChange?: (val: string) => void;
  onExecute?: () => void;
}

const SqlMonacoEditor = forwardRef<SqlEditorHandle, SqlMonacoEditorProps>(function SqlMonacoEditor(
  { value, dialect, onChange, onExecute },
  ref,
) {
  const isDark = useDarkMode();
  const { settings: fontSettings, activeMonoFont } = useFontSettings();
  const editorInstanceRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const lastValueRef = useRef(value);
  const onExecuteRef = useRef(onExecute);
  onExecuteRef.current = onExecute;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const editorLanguage = getMonacoLanguageForDialect(dialect);

  // Dynamically update Monaco model language when dialect changes
  useEffect(() => {
    const inst = editorInstanceRef.current;
    if (!inst) return;
    const model = inst.getModel();
    if (model) {
      monaco.editor.setModelLanguage(model, editorLanguage);
    }
  }, [editorLanguage]);

  useImperativeHandle(
    ref,
    () => ({
      getValue: () => {
        return editorInstanceRef.current
          ? editorInstanceRef.current.getValue()
          : lastValueRef.current;
      },
      setValue: (newVal: string) => {
        lastValueRef.current = newVal;
        const inst = editorInstanceRef.current;
        if (inst) {
          if (inst.getValue() !== newVal) {
            inst.setValue(newVal);
          }
        }
      },
      insertText: (text: string) => {
        const inst = editorInstanceRef.current;
        if (inst) {
          const selection = inst.getSelection();
          if (selection) {
            inst.executeEdits("insert", [
              {
                range: selection,
                text,
                forceMoveMarkers: true,
              },
            ]);
            inst.focus();
          } else {
            inst.trigger("keyboard", "type", { text });
          }
        }
      },
      getSelectionText: () => {
        const inst = editorInstanceRef.current;
        if (!inst) return "";
        const selection = inst.getSelection();
        if (!selection || selection.isEmpty()) return "";
        return inst.getModel()?.getValueInRange(selection) ?? "";
      },
      getCurrentStatementOrSelection: () => {
        const inst = editorInstanceRef.current;
        if (!inst) return "";
        const model = inst.getModel();
        if (!model) return inst.getValue();

        // 1. If text is selected, return the selected query/queries
        const selection = inst.getSelection();
        if (selection && !selection.isEmpty()) {
          const selected = model.getValueInRange(selection)?.trim();
          if (selected) return selected;
        }

        // 2. If no text selected, find statement around cursor position
        const position = inst.getPosition();
        const fullText = model.getValue();
        if (!position || !fullText.includes(";")) {
          return fullText;
        }

        const offset = model.getOffsetAt(position);
        return extractStatementAtOffset(fullText, offset);
      },
      formatSql: () => {
        const inst = editorInstanceRef.current;
        if (!inst) return;
        const model = inst.getModel();
        if (!model) {
          inst.getAction("editor.action.formatDocument")?.run();
          return;
        }

        const selection = inst.getSelection();
        if (selection && !selection.isEmpty()) {
          const raw = model.getValueInRange(selection);
          const formatted = formatSqlQuery(raw, { dialect });
          inst.executeEdits("formatSql", [
            {
              range: selection,
              text: formatted,
              forceMoveMarkers: true,
            },
          ]);
        } else {
          const raw = model.getValue();
          const formatted = formatSqlQuery(raw, { dialect });
          inst.executeEdits("formatSql", [
            {
              range: model.getFullModelRange(),
              text: formatted,
              forceMoveMarkers: true,
            },
          ]);
        }
      },
      focus: () => {
        editorInstanceRef.current?.focus();
      },
    }),
    [dialect],
  );

  useEffect(() => {
    const inst = editorInstanceRef.current;
    if (inst && inst.getValue() !== value) {
      inst.setValue(value);
      lastValueRef.current = value;
    }
  }, [value]);

  const handleEditorMount: OnMount = (editor, m) => {
    editorInstanceRef.current = editor;
    m.editor.setTheme(isDark ? "tester-dark" : "tester-light");

    const model = editor.getModel();
    if (model) {
      m.editor.setModelLanguage(model, editorLanguage);
    }

    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        m.editor.remeasureFonts();
        editor.layout();
      });
    }

    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => {
      onExecuteRef.current?.();
    });

    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => {
      window.dispatchEvent(new CustomEvent("tester:save-script"));
    });

    editor.onDidChangeModelContent(() => {
      const val = editor.getValue();
      lastValueRef.current = val;
      onChangeRef.current?.(val);
    });
  };

  useEffect(() => {
    monaco.editor.setTheme(isDark ? "tester-dark" : "tester-light");
  }, [isDark]);

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden bg-canvas">
      <div className="absolute inset-0">
        <Editor
          height="100%"
          width="100%"
          language={editorLanguage}
          defaultLanguage={editorLanguage}
          theme={isDark ? "tester-dark" : "tester-light"}
          defaultValue={value}
          onMount={handleEditorMount}
          options={{
            automaticLayout: true,
            minimap: { enabled: false },
            fontFamily: activeMonoFont.family,
            fontSize: fontSettings.editorFontSize,
            fontLigatures: fontSettings.ligatures,
            lineNumbers: "on",
            scrollBeyondLastLine: false,
            wordWrap: "on",
            padding: { top: 10, bottom: 10 },
            fixedOverflowWidgets: true,
            overviewRulerLanes: 0,
            overviewRulerBorder: false,
            hideCursorInOverviewRuler: true,
            acceptSuggestionOnEnter: "smart",
            tabCompletion: "on",
            quickSuggestions: {
              other: true,
              comments: false,
              strings: false,
            },
            suggest: {
              showWords: true,
              snippetsPreventQuickSuggestions: false,
            },
            parameterHints: {
              enabled: true,
              cycle: true,
            },
            scrollbar: {
              vertical: "auto",
              horizontal: "auto",
              verticalScrollbarSize: 8,
              horizontalScrollbarSize: 8,
              useShadows: false,
              alwaysConsumeMouseWheel: false,
            },
          }}
        />
      </div>
    </div>
  );
});

export interface WorkbookTab {
  id: string;
  title: string;
  sql: string;
  databaseId: string | null;
  dialect?: SqlDialect;
  result: WorkbookQueryResult | null;
  runError: string | null;
  running: boolean;
  activeScriptId: string | null;
  isMaximized: boolean;
}

const STORAGE_TABS_KEY = "tester_workbook_tabs_v2";

export function WorkbookScreen() {
  const navigate = useNavigate();
  const {
    team: teamIdFromSearch,
    database: databaseFromSearch,
    exampleSeed: exampleSeedFromSearch,
  } = useSearch({ strict: false }) as {
    team?: string;
    database?: string;
    exampleSeed?: string;
  };

  const [databases, setDatabases] = useState<PrivateWorkbookDatabase[]>([]);
  const [schemaRevision, setSchemaRevision] = useState(0);
  const [schemaPanelOpen, setSchemaPanelOpen] = useState(true);
  const [selectedTable, setSelectedTable] = useState<WorkbookTable | null>(null);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [scripts, setScripts] = useState<WorkbookScript[]>([]);
  const [dbDialogOpen, setDbDialogOpen] = useState(false);
  const [couchbaseDialogOpen, setCouchbaseDialogOpen] = useState(false);
  const [editingConnection, setEditingConnection] = useState<WorkbookConnection | null>(null);
  const [postgresDialogOpen, setPostgresDialogOpen] = useState(false);
  const [editingPostgresConn, setEditingPostgresConn] = useState<WorkbookConnection | null>(null);
  const [oracleDialogOpen, setOracleDialogOpen] = useState(false);
  const [editingOracleConn, setEditingOracleConn] = useState<WorkbookConnection | null>(null);
  const [mysqlDialogOpen, setMysqlDialogOpen] = useState(false);
  const [editingMysqlConn, setEditingMysqlConn] = useState<WorkbookConnection | null>(null);
  const [mariadbDialogOpen, setMariadbDialogOpen] = useState(false);
  const [editingMariadbConn, setEditingMariadbConn] = useState<WorkbookConnection | null>(null);
  const [mssqlDialogOpen, setMssqlDialogOpen] = useState(false);
  const [editingMssqlConn, setEditingMssqlConn] = useState<WorkbookConnection | null>(null);
  const [commonDialogOpen, setCommonDialogOpen] = useState(false);
  const [commonDialogEngine, setCommonDialogEngine] = useState<ConnectionEngine>("postgres");
  const [commonDialogConn, setCommonDialogConn] = useState<WorkbookConnection | null>(null);

  const openCommonDialog = (engine: ConnectionEngine, conn?: WorkbookConnection | null) => {
    setCommonDialogEngine(conn?.engine || engine);
    setCommonDialogConn(conn ?? null);
    setCommonDialogOpen(true);
  };
  const [connections, setConnections] = useState<WorkbookConnection[]>([]);
  const [dropzoneOpen, setDropzoneOpen] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editTitleText, setEditTitleText] = useState("");

  const editorRef = useRef<SqlEditorHandle | null>(null);
  const exampleSeedPendingRef = useRef(false);

  useEffect(() => {
    const handleDragOver = (e: DragEvent) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) {
        e.preventDefault();
      }
    };
    const handleDrop = (e: DragEvent) => {
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        const files = Array.from(e.dataTransfer.files);
        const hasDbFile = files.some((f) =>
          /\.(db|sqlite|sqlite3|duckdb|parquet|csv|wal)$/i.test(f.name),
        );
        if (hasDbFile) {
          e.preventDefault();
          setDropzoneOpen(true);
        }
      }
    };
    window.addEventListener("dragover", handleDragOver);
    window.addEventListener("drop", handleDrop);
    return () => {
      window.removeEventListener("dragover", handleDragOver);
      window.removeEventListener("drop", handleDrop);
    };
  }, []);

  const [tabs, setTabs] = useState<WorkbookTab[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_TABS_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as WorkbookTab[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((t) => ({ ...t, running: false, result: null, runError: null }));
        }
      }
    } catch {
      // ignore
    }
    return [
      {
        id: "tab-1",
        title: "Query 1",
        sql: DEFAULT_SQL,
        databaseId: databaseFromSearch ?? null,
        result: null,
        runError: null,
        running: false,
        activeScriptId: null,
        isMaximized: false,
      },
    ];
  });

  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0]?.id ?? "tab-1");

  const resetGenRef = useRef(getSessionResetGeneration());

  useEffect(() => {
    return registerSessionResetHandler(() => {
      resetGenRef.current = getSessionResetGeneration();
      const freshId = `tab-${Date.now()}`;
      setDatabases([]);
      setConnections([]);
      setScripts([]);
      setSelectedTable(null);
      setTabs([
        {
          id: freshId,
          title: "Query 1",
          sql: DEFAULT_SQL,
          databaseId: null,
          dialect: "all",
          result: null,
          runError: null,
          running: false,
          activeScriptId: null,
          isMaximized: false,
        },
      ]);
      setActiveTabId(freshId);
    });
  }, []);

  useEffect(() => {
    const scheduledGen = resetGenRef.current;
    const timer = setTimeout(() => {
      if (getSessionResetGeneration() !== scheduledGen) return;
      try {
        localStorage.setItem(STORAGE_TABS_KEY, JSON.stringify(tabs));
      } catch {
        // Storage quota exceeded or private mode
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [tabs]);

  const DEFAULT_TAB: WorkbookTab = {
    id: "tab-1",
    title: "Query 1",
    sql: DEFAULT_SQL,
    databaseId: null,
    dialect: "all",
    result: null,
    runError: null,
    running: false,
    activeScriptId: null,
    isMaximized: false,
  };
  const activeTab: WorkbookTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? DEFAULT_TAB;
  const selectedDatabaseId = activeTab.databaseId;

  const [rowLimit, setRowLimit] = useState<number>(() => getStoredRowLimit());

  const handleRowLimitChange = useCallback((newLimit: number) => {
    setRowLimit(newLimit);
    setStoredRowLimit(newLimit);
  }, []);

  const updateActiveTab = useCallback(
    (patch: Partial<WorkbookTab>) => {
      setTabs((prev) => prev.map((t) => (t.id === activeTabId ? { ...t, ...patch } : t)));
    },
    [activeTabId],
  );

  const [storageQuota, setStorageQuota] = useState<StorageQuotaInfo | null>(null);

  const refreshDatabases = useCallback(async () => {
    const response = await get<PrivateWorkbookDatabasesResponse>("/api/workbook/databases");
    setDatabases(response.databases);
    if (response.storage) {
      setStorageQuota(response.storage);
    }
    return response.databases;
  }, []);

  const refreshConnections = useCallback(async () => {
    try {
      const response = await get<{ connections: WorkbookConnection[] }>(connectionsApi.base);
      setConnections(response.connections);
      registerCouchbaseConnectionIds(
        response.connections.filter((c) => !c.engine || c.engine === "couchbase").map((c) => c.id),
      );
      for (const c of response.connections) {
        registerConnectionEngine(c.id, c.engine);
      }
      return response.connections;
    } catch (err: unknown) {
      console.error("Failed to load connections:", err);
      return [];
    }
  }, []);

  useServerChanges(["workbook:connections"], () => void refreshConnections());
  useServerChanges(["workbook:databases"], () => void refreshDatabases());

  const handleDeleteDatabase = useCallback(
    async (databaseId: string) => {
      await del(`/api/workbook/databases/${databaseId}`);
      const remaining = await refreshDatabases();
      setTabs((prev) =>
        prev.map((t) =>
          t.databaseId === databaseId ? { ...t, databaseId: remaining[0]?.id ?? null } : t,
        ),
      );
    },
    [refreshDatabases],
  );

  const handleDeleteConnection = useCallback(
    async (connectionId: string) => {
      await del(connectionsApi.item(connectionId));
      const remaining = await refreshConnections();
      setTabs((prev) =>
        prev.map((t) =>
          t.databaseId === connectionId
            ? { ...t, databaseId: remaining[0]?.id ?? databases[0]?.id ?? null, dialect: "all" }
            : t,
        ),
      );
    },
    [databases, refreshConnections],
  );

  const isCouchbaseDatabase = useCallback(
    (id?: string | null) =>
      Boolean(
        id &&
          (connections.some((c) => c.id === id) ||
            (id === selectedDatabaseId && activeTab.dialect === "couchbase") ||
            (!databases.some((d) => d.id === id) && !id.startsWith("ephemeral-"))),
      ),
    [connections, databases, selectedDatabaseId, activeTab.dialect],
  );

  const refreshScripts = useCallback(
    (dbId?: string | null) => {
      const targetId = dbId ?? selectedDatabaseId;
      if (!targetId) {
        setScripts([]);
        return;
      }
      const isCouchbase = isCouchbaseDatabase(targetId);
      const endpoint = isCouchbase
        ? `${connectionsApi.base}/${targetId}/scripts`
        : `/api/workbook/databases/${targetId}/scripts`;

      void get<{ scripts: WorkbookScript[] }>(endpoint)
        .then((res) => setScripts(res.scripts))
        .catch(() => setScripts([]));
    },
    [isCouchbaseDatabase, selectedDatabaseId],
  );

  useEffect(() => {
    let cancelled = false;
    async function initDatabasesAndConnections() {
      try {
        const [dbsResponse, connsResponse] = await Promise.all([
          get<PrivateWorkbookDatabasesResponse>("/api/workbook/databases").catch(() => null),
          get<{ connections: WorkbookConnection[] }>(connectionsApi.base).catch(() => null),
        ]);
        if (cancelled) return;

        const loadedDbs = dbsResponse?.databases ?? [];
        const loadedConns = connsResponse?.connections ?? [];

        setDatabases(loadedDbs);
        if (dbsResponse?.storage) {
          setStorageQuota(dbsResponse.storage);
        }
        setConnections(loadedConns);
        registerCouchbaseConnectionIds(
          loadedConns.filter((c) => !c.engine || c.engine === "couchbase").map((c) => c.id),
        );
        for (const c of loadedConns) {
          registerConnectionEngine(c.id, c.engine);
        }

        setTabs((prev) =>
          prev.map((t) => {
            const existsInDbs = loadedDbs.some((d) => d.id === t.databaseId);
            const matchedConn = loadedConns.find((c) => c.id === t.databaseId);
            const isEphemeral = Boolean(
              t.databaseId?.startsWith("ephemeral-") && ephemeralStore.get(t.databaseId),
            );

            if (matchedConn) {
              const connDialect: SqlDialect =
                matchedConn.engine === "postgres"
                  ? "postgres"
                  : matchedConn.engine === "oracle"
                    ? "oracle"
                    : matchedConn.engine === "mysql"
                      ? "mysql"
                      : matchedConn.engine === "mariadb"
                        ? "mariadb"
                        : matchedConn.engine === "mssql"
                          ? "mssql"
                          : "couchbase";
              return {
                ...t,
                dialect: connDialect,
              };
            }

            if (existsInDbs || isEphemeral) {
              return t;
            }

            const targetFromSearch = databaseFromSearch;
            const searchConn = loadedConns.find((c) => c.id === targetFromSearch);
            const searchIsDb = loadedDbs.some((d) => d.id === targetFromSearch);

            if (targetFromSearch && (searchConn || searchIsDb)) {
              const detectedDialect: SqlDialect = searchConn
                ? searchConn.engine === "postgres"
                  ? "postgres"
                  : searchConn.engine === "oracle"
                    ? "oracle"
                    : searchConn.engine === "mysql"
                      ? "mysql"
                      : searchConn.engine === "mariadb"
                        ? "mariadb"
                        : searchConn.engine === "mssql"
                          ? "mssql"
                          : "couchbase"
                : "all";
              return {
                ...t,
                databaseId: targetFromSearch,
                dialect: detectedDialect,
              };
            }

            const fallbackConn = loadedConns[0];
            const fallbackId = loadedDbs[0]?.id ?? fallbackConn?.id ?? null;
            const fallbackDialect: SqlDialect =
              fallbackConn && fallbackConn.id === fallbackId
                ? fallbackConn.engine === "postgres"
                  ? "postgres"
                  : fallbackConn.engine === "oracle"
                    ? "oracle"
                    : fallbackConn.engine === "mysql"
                      ? "mysql"
                      : fallbackConn.engine === "mariadb"
                        ? "mariadb"
                        : fallbackConn.engine === "mssql"
                          ? "mssql"
                          : "couchbase"
                : "all";
            return {
              ...t,
              databaseId: fallbackId,
              dialect: fallbackDialect,
              activeScriptId: null,
            };
          }),
        );
      } catch {
        if (!cancelled) {
          setDatabases([]);
        }
      }
    }
    void initDatabasesAndConnections();
    return () => {
      cancelled = true;
    };
  }, [databaseFromSearch]);

  useEffect(() => {
    refreshScripts(selectedDatabaseId);
  }, [selectedDatabaseId, refreshScripts]);

  useEffect(() => {
    setActiveSqlDatabase(selectedDatabaseId);
    const tabDialect = activeTab?.dialect;
    const matchedConn = connections.find((c) => c.id === selectedDatabaseId);
    if (tabDialect) {
      setActiveSqlDialect(tabDialect);
    } else if (selectedDatabaseId?.startsWith("ephemeral-duckdb")) {
      setActiveSqlDialect("duckdb");
    } else if (selectedDatabaseId?.startsWith("ephemeral-sqlite")) {
      setActiveSqlDialect("sqlite");
    } else if (matchedConn?.engine === "postgres") {
      setActiveSqlDialect("postgres");
    } else if (matchedConn?.engine === "oracle") {
      setActiveSqlDialect("oracle");
    } else if (matchedConn?.engine === "mysql") {
      setActiveSqlDialect("mysql");
    } else if (matchedConn?.engine === "mariadb") {
      setActiveSqlDialect("mariadb");
    } else if (matchedConn?.engine === "mssql") {
      setActiveSqlDialect("mssql");
    } else if (matchedConn) {
      setActiveSqlDialect("couchbase");
    } else {
      setActiveSqlDialect("all");
    }
  }, [selectedDatabaseId, activeTab?.dialect, connections]);

  useEffect(() => {
    const toggleSchemaPanel = () => setSchemaPanelOpen((open) => !open);
    window.addEventListener("tester:toggle-schema-panel", toggleSchemaPanel);
    return () => window.removeEventListener("tester:toggle-schema-panel", toggleSchemaPanel);
  }, []);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("tester:schema-panel-open", {
        detail: { open: schemaPanelOpen },
      }),
    );
  }, [schemaPanelOpen]);

  const selectDatabaseForActiveTab = useCallback(
    (databaseId: string, customSql?: string | null) => {
      let starterSql: string | undefined;
      const targetConn = connections.find((c) => c.id === databaseId);

      if (customSql !== undefined) {
        starterSql = customSql ?? undefined;
      } else if (databaseId.startsWith("ephemeral-")) {
        const ephem = ephemeralStore.get(databaseId);
        const firstTable = ephem?.tables?.[0]?.name;
        if (firstTable) {
          starterSql = `SELECT *\nFROM "${firstTable}"\nLIMIT 100;`;
        }
      } else if (targetConn) {
        if (targetConn.engine === "postgres") {
          starterSql = "SELECT current_database(), current_user, version();";
        } else if (targetConn.engine === "oracle") {
          starterSql = "SELECT * FROM dual;";
        } else if (targetConn.engine === "mysql" || targetConn.engine === "mariadb") {
          starterSql = "SELECT DATABASE(), USER(), VERSION();";
        } else if (targetConn.engine === "mssql") {
          starterSql =
            "SELECT DB_NAME() AS [Database], SYSTEM_USER AS [User], @@VERSION AS [Version];";
        } else {
          const bucket = targetConn.couchbase?.bucket;
          const scope = targetConn.couchbase?.scope;
          if (bucket && scope) {
            starterSql = `SELECT *\nFROM \`${bucket}\`.\`${scope}\`.\`_default\`\nLIMIT 10;`;
          } else if (bucket) {
            starterSql = `SELECT *\nFROM \`${bucket}\`\nLIMIT 10;`;
          } else {
            starterSql = `SELECT 1;`;
          }
        }
      }

      const currentVal = editorRef.current?.getValue();
      const shouldReplaceSql =
        customSql !== undefined ||
        (starterSql &&
          (!currentVal ||
            currentVal.trim() === DEFAULT_SQL.trim() ||
            currentVal.trim() === "SELECT 1;" ||
            currentVal.trim() === ""));

      if (shouldReplaceSql && starterSql) {
        editorRef.current?.setValue(starterSql);
      }

      const detectedDialect: SqlDialect = databaseId.startsWith("ephemeral-duckdb")
        ? "duckdb"
        : databaseId.startsWith("ephemeral-sqlite")
          ? "sqlite"
          : targetConn?.engine === "postgres"
            ? "postgres"
            : targetConn?.engine === "oracle"
              ? "oracle"
              : targetConn?.engine === "mysql"
                ? "mysql"
                : targetConn?.engine === "mariadb"
                  ? "mariadb"
                  : targetConn?.engine === "mssql"
                    ? "mssql"
                    : targetConn?.engine === "couchbase"
                      ? "couchbase"
                      : targetConn || !databases.some((d) => d.id === databaseId)
                        ? "couchbase"
                        : "all";

      updateActiveTab({
        databaseId,
        dialect: detectedDialect,
        activeScriptId: null,
        result: null,
        runError: null,
        ...(shouldReplaceSql && starterSql ? { sql: starterSql } : {}),
      });
      setSelectedTable(null);
      setActiveSqlDatabase(databaseId);
      setActiveSqlDialect(detectedDialect);
      setSchemaRevision((rev) => rev + 1);

      if (databaseId.startsWith("ephemeral-")) {
        return;
      }

      void navigate({
        to: "/databases/workbook",
        search: (previous) => ({
          ...previous,
          database: databaseId,
          exampleSeed: undefined,
        }),
      });
    },
    [connections, databases, navigate, updateActiveTab],
  );

  const applyExampleSeed = useCallback(
    async (databaseId: string) => {
      updateActiveTab({
        sql: EXAMPLE_SEED_SQL,
        activeScriptId: null,
        result: null,
        runError: null,
        running: true,
      });
      editorRef.current?.setValue(EXAMPLE_SEED_SQL);
      setBanner(null);

      try {
        const res = await post<WorkbookQueryResult>(`/api/workbook/databases/${databaseId}/query`, {
          sql: EXAMPLE_SEED_SQL,
        });
        updateActiveTab({ result: res, running: false });
        setBanner("Example data loaded — try json_extract on metadata or payload.");
        setSchemaRevision((revision) => revision + 1);
      } catch (err: unknown) {
        const state = apiErrorState(err);
        const errMsg = state.formMessage || "Query failed";
        updateActiveTab({
          runError: errMsg,
          running: false,
        });
        const isQuota =
          (err instanceof ApiError && (err.status === 413 || err.code.includes("quota"))) ||
          errMsg.toLowerCase().includes("quota") ||
          errMsg.toLowerCase().includes("limit");
        if (isQuota) {
          setStorageToast(errMsg);
        }
      }
    },
    [updateActiveTab],
  );

  useEffect(() => {
    if (exampleSeedFromSearch !== "1" || !selectedDatabaseId) return;
    if (exampleSeedPendingRef.current) return;
    exampleSeedPendingRef.current = true;
    void applyExampleSeed(selectedDatabaseId).finally(() => {
      exampleSeedPendingRef.current = false;
      void navigate({
        to: "/databases/workbook",
        search: (previous) => ({ ...previous, exampleSeed: undefined }),
        replace: true,
      });
    });
  }, [applyExampleSeed, exampleSeedFromSearch, navigate, selectedDatabaseId]);

  const onDatabaseCreated = useCallback(
    async (database: PrivateWorkbookDatabase, kind: DatabaseCreateKind) => {
      await refreshDatabases();
      selectDatabaseForActiveTab(database.id);
      if (kind === "example") {
        await applyExampleSeed(database.id);
      }
    },
    [applyExampleSeed, refreshDatabases, selectDatabaseForActiveTab],
  );

  const createNewTab = () => {
    const newId = `tab-${Date.now()}`;
    const newTab: WorkbookTab = {
      id: newId,
      title: `Query ${tabs.length + 1}`,
      sql: DEFAULT_SQL,
      databaseId: selectedDatabaseId ?? databases[0]?.id ?? null,
      result: null,
      runError: null,
      running: false,
      activeScriptId: null,
      isMaximized: false,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newId);
  };

  const closeTab = (idToClose: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (tabs.length <= 1) return;
    const index = tabs.findIndex((t) => t.id === idToClose);
    const newTabs = tabs.filter((t) => t.id !== idToClose);
    setTabs(newTabs);
    if (activeTabId === idToClose) {
      const nextActive = newTabs[Math.max(0, index - 1)] ?? newTabs[0];
      if (nextActive) setActiveTabId(nextActive.id);
    }
  };

  const switchTab = (nextTabId: string) => {
    const currentSql = editorRef.current?.getValue();
    if (currentSql !== undefined) {
      setTabs((prev) => prev.map((t) => (t.id === activeTabId ? { ...t, sql: currentSql } : t)));
    }
    setActiveTabId(nextTabId);
  };

  const startRenameTab = (tab: WorkbookTab, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingTabId(tab.id);
    setEditTitleText(tab.title);
  };

  const saveRenameTab = (tabId: string) => {
    const trimmed = editTitleText.trim();
    if (trimmed) {
      setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, title: trimmed } : t)));
    }
    setEditingTabId(null);
  };

  const activeAbortControllerRef = useRef<AbortController | null>(null);
  const activeClientContextIdRef = useRef<string | null>(null);
  const [heavyQueryGuard, setHeavyQueryGuard] = useState<{
    sql: string;
    estimatedRows: number;
    reason: string;
    suggestedSql: string;
  } | null>(null);
  const [skipHeavyGuard, setSkipHeavyGuard] = useState(false);
  const [storageManagerOpen, setStorageManagerOpen] = useState(false);
  const [storageToast, setStorageToast] = useState<string | null>(null);

  const cancelQuery = useCallback(async () => {
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
      activeAbortControllerRef.current = null;
    }
    if (selectedDatabaseId && !selectedDatabaseId.startsWith("ephemeral-")) {
      try {
        const isCouchbase = isCouchbaseDatabase(selectedDatabaseId);
        if (isCouchbase) {
          const clientContextId = activeClientContextIdRef.current;
          if (clientContextId) {
            await post(`${connectionsApi.base}/${selectedDatabaseId}/cancel`, { clientContextId });
          }
        } else {
          await post(`/api/workbook/databases/${selectedDatabaseId}/cancel`, {});
        }
      } catch {
        // Ignored
      }
    }
    updateActiveTab({
      running: false,
      runError: "Query was cancelled by user.",
    });
  }, [isCouchbaseDatabase, selectedDatabaseId, updateActiveTab]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && activeTab.running) {
        void cancelQuery();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeTab.running, cancelQuery]);

  const runQuery = useCallback(
    async (
      overrideSql?: string,
      bypassGuard = false,
      targetDatabaseId?: string,
      overrideRowLimit?: number,
    ) => {
      const activeDbId = targetDatabaseId ?? selectedDatabaseId;
      if (!activeDbId) {
        updateActiveTab({
          runError: "Select or attach a database before running queries.",
        });
        return;
      }
      const sqlToExecute = overrideSql ?? editorRef.current?.getValue() ?? activeTab.sql;
      const limitToUse = overrideRowLimit ?? rowLimit;

      if (!bypassGuard && !skipHeavyGuard) {
        const heavy = detectHeavyQuery(sqlToExecute);
        if (heavy.isHeavy && heavy.suggestedSql) {
          setHeavyQueryGuard({
            sql: sqlToExecute,
            estimatedRows: heavy.estimatedRows ?? 1000000,
            reason: heavy.reason ?? "Heavy query detected",
            suggestedSql: heavy.suggestedSql,
          });
          return;
        }
      }

      const controller = new AbortController();
      activeAbortControllerRef.current = controller;

      updateActiveTab({
        running: true,
        runError: null,
        result: null,
      });

      // Route in-browser queries to ephemeral WASM runtime
      if (activeDbId.startsWith("ephemeral-")) {
        try {
          const res = await ephemeralStore.executeQuery(activeDbId, sqlToExecute, limitToUse);
          updateActiveTab({
            result: res,
            running: false,
          });
          if (res.truncated) {
            const count = res.rows?.length ?? limitToUse;
            toast.warning("Output capped by tool limit", {
              description: `Query output was capped at ${count.toLocaleString()} rows by the configured limit (${limitToUse.toLocaleString()}). You can increase or change the limit in the toolbar.`,
              duration: 6000,
            });
          }
          if (/^\s*(CREATE|DROP|ALTER)\b/i.test(sqlToExecute)) {
            setSchemaRevision((revision) => revision + 1);
          }
        } catch (err: unknown) {
          updateActiveTab({
            runError: err instanceof Error ? err.message : String(err),
            running: false,
          });
        } finally {
          if (activeAbortControllerRef.current === controller) {
            activeAbortControllerRef.current = null;
          }
        }
        return;
      }

      // Route Couchbase queries to /api/workbook/connections/:id/query
      const targetConn = connections.find((c) => c.id === activeDbId);
      const isCouchbase = Boolean(
        targetConn ||
          isCouchbaseDatabase(activeDbId) ||
          (activeDbId === selectedDatabaseId && activeTab.dialect === "couchbase") ||
          (!databases.some((d) => d.id === activeDbId) && !activeDbId.startsWith("ephemeral-")),
      );
      if (isCouchbase) {
        const clientContextId =
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : `cb-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        activeClientContextIdRef.current = clientContextId;
        const clientStartTime = performance.now();
        try {
          const res = await post<ConnectionQueryResult>(
            `${connectionsApi.base}/${activeDbId}/query`,
            {
              statement: sqlToExecute,
              service: "query",
              clientContextId,
              maxRows: limitToUse,
            },
            { signal: controller.signal },
          );
          const totalDurationMs = Math.max(1, Math.round(performance.now() - clientStartTime));
          updateActiveTab({
            result: {
              ...res,
              durationMs: totalDurationMs,
            },
            running: false,
          });
          if (res.truncated) {
            const count = res.rows?.length ?? limitToUse;
            toast.warning("Output capped by tool limit", {
              description: `Query output was capped at ${count.toLocaleString()} rows by the configured limit (${limitToUse.toLocaleString()}). You can increase or change the limit in the toolbar.`,
              duration: 6000,
            });
          }
          if (/^\s*(CREATE|DROP|ALTER|BUILD)\b/i.test(sqlToExecute)) {
            setSchemaRevision((revision) => revision + 1);
          }
        } catch (err: unknown) {
          if (controller.signal.aborted) {
            updateActiveTab({
              runError: "Query was cancelled by user.",
              running: false,
            });
            return;
          }
          const state = apiErrorState(err);
          const errMsg = state.formMessage || "Query failed";
          updateActiveTab({
            runError: errMsg,
            running: false,
          });
        } finally {
          if (activeAbortControllerRef.current === controller) {
            activeAbortControllerRef.current = null;
          }
        }
        return;
      }

      const clientStartTime = performance.now();
      try {
        const res = await post<WorkbookQueryResult>(
          `/api/workbook/databases/${activeDbId}/query`,
          {
            sql: sqlToExecute,
            maxRows: limitToUse,
          },
          { signal: controller.signal },
        );
        const totalDurationMs = Math.max(1, Math.round(performance.now() - clientStartTime));
        updateActiveTab({
          result: {
            ...res,
            durationMs: totalDurationMs,
          },
          running: false,
        });
        if (res.truncated) {
          const count = res.rows?.length ?? limitToUse;
          toast.warning("Output capped by tool limit", {
            description: `Query output was capped at ${count.toLocaleString()} rows by the configured limit (${limitToUse.toLocaleString()}). You can increase or change the limit in the toolbar.`,
            duration: 6000,
          });
        }
        if (/^\s*(CREATE|DROP|ALTER|VACUUM|ATTACH|DETACH)\b/i.test(sqlToExecute)) {
          setSchemaRevision((revision) => revision + 1);
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          updateActiveTab({
            runError: "Query was cancelled by user.",
            running: false,
          });
          return;
        }
        const state = apiErrorState(err);
        const errMsg = state.formMessage || "Query failed";
        updateActiveTab({
          runError: errMsg,
          running: false,
        });
        const isQuota =
          (err instanceof ApiError && (err.status === 413 || err.code.includes("quota"))) ||
          errMsg.toLowerCase().includes("quota") ||
          errMsg.toLowerCase().includes("limit");
        if (isQuota) {
          setStorageToast(errMsg);
        }
      } finally {
        if (activeAbortControllerRef.current === controller) {
          activeAbortControllerRef.current = null;
        }
      }
    },
    [
      connections,
      databases,
      selectedDatabaseId,
      activeTab.sql,
      activeTab.dialect,
      isCouchbaseDatabase,
      updateActiveTab,
      skipHeavyGuard,
    ],
  );

  const onDatabaseOpened = useCallback(
    (databaseId: string) => {
      selectDatabaseForActiveTab(databaseId);
      const ephem = ephemeralStore.get(databaseId);
      const firstTable = ephem?.tables[0]?.name;
      if (firstTable) {
        const initialSql = `SELECT *\nFROM "${firstTable}"\nLIMIT 100;`;
        void runQuery(initialSql, false, databaseId);
      }
    },
    [runQuery, selectDatabaseForActiveTab],
  );

  const runSelection = useCallback(
    (overrideSql?: string, bypassGuard = false, overrideRowLimit?: number) => {
      const targetSql =
        overrideSql ||
        editorRef.current?.getCurrentStatementOrSelection() ||
        editorRef.current?.getValue() ||
        activeTab.sql;
      if (targetSql?.trim()) {
        void runQuery(targetSql.trim(), bypassGuard, undefined, overrideRowLimit);
      } else {
        void runQuery(undefined, bypassGuard, undefined, overrideRowLimit);
      }
    },
    [runQuery, activeTab.sql],
  );

  const formatSql = useCallback(() => {
    editorRef.current?.formatSql();
  }, []);

  const clearSql = useCallback(() => {
    editorRef.current?.setValue("");
    updateActiveTab({ sql: "", result: null, runError: null });
  }, [updateActiveTab]);

  const saveScript = useCallback(async () => {
    if (!selectedDatabaseId) return;
    setBanner(null);
    const currentSql = editorRef.current?.getValue() ?? activeTab.sql;
    const isCouchbase = isCouchbaseDatabase(selectedDatabaseId);
    const endpoint = isCouchbase
      ? `${connectionsApi.base}/${selectedDatabaseId}/scripts`
      : `/api/workbook/databases/${selectedDatabaseId}/scripts`;
    try {
      const res = await post<{ script: WorkbookScript }>(endpoint, {
        id: activeTab.activeScriptId,
        title: activeTab.title || "Untitled query",
        sqlText: currentSql,
      });
      updateActiveTab({
        activeScriptId: res.script.id,
        title: res.script.title,
      });
      refreshScripts(selectedDatabaseId);
      setBanner("Script saved successfully.");
    } catch (err: unknown) {
      updateActiveTab({ runError: apiErrorState(err).formMessage });
    }
  }, [selectedDatabaseId, activeTab, isCouchbaseDatabase, updateActiveTab, refreshScripts]);

  useEffect(() => {
    const handleSave = () => {
      void saveScript();
    };
    window.addEventListener("tester:save-script", handleSave);
    return () => window.removeEventListener("tester:save-script", handleSave);
  }, [saveScript]);

  const loadScript = (script: WorkbookScript) => {
    updateActiveTab({
      activeScriptId: script.id,
      title: script.title,
      sql: script.sqlText || DEFAULT_SQL,
      result: null,
      runError: null,
    });
    editorRef.current?.setValue(script.sqlText || DEFAULT_SQL);
  };

  const onPreviewTable = (tableOrName: WorkbookTable | string, databaseId?: string) => {
    const targetDbId = databaseId ?? selectedDatabaseId;
    const sql = `SELECT *\nFROM ${quoteSqlIdent(tableOrName)}\nLIMIT 100;`;
    if (targetDbId && targetDbId !== selectedDatabaseId) {
      selectDatabaseForActiveTab(targetDbId, sql);
    } else {
      editorRef.current?.setValue(sql);
      updateActiveTab({ sql });
    }
    void runQuery(sql, false, targetDbId ?? undefined);
  };

  const onCountTable = (tableOrName: WorkbookTable | string, databaseId?: string) => {
    const targetDbId = databaseId ?? selectedDatabaseId;
    const sql = `SELECT COUNT(*) AS total_count\nFROM ${quoteSqlIdent(tableOrName)};`;
    if (targetDbId && targetDbId !== selectedDatabaseId) {
      selectDatabaseForActiveTab(targetDbId, sql);
    } else {
      editorRef.current?.setValue(sql);
      updateActiveTab({ sql });
    }
    void runQuery(sql, false, targetDbId ?? undefined);
  };

  const onPickColumn = (
    _tableOrName: WorkbookTable | string,
    columnName: string,
    databaseId?: string,
  ) => {
    if (databaseId && databaseId !== selectedDatabaseId) {
      selectDatabaseForActiveTab(databaseId, null);
    }
    editorRef.current?.insertText(` ${quoteSqlIdent(columnName)} `);
  };

  const activeEphemeral = selectedDatabaseId?.startsWith("ephemeral-")
    ? ephemeralStore.get(selectedDatabaseId)
    : null;
  const activeConnection = connections.find((c) => c.id === selectedDatabaseId);
  const activeDatabase = activeEphemeral
    ? {
        id: activeEphemeral.id,
        name: activeEphemeral.name,
        createdAt: activeEphemeral.createdAt,
        updatedAt: activeEphemeral.createdAt,
      }
    : databases.find((d) => d.id === selectedDatabaseId);
  const activeDbName = activeEphemeral?.name ?? activeDatabase?.name ?? activeConnection?.name;
  const showResults = activeTab.running || activeTab.runError !== null || activeTab.result !== null;

  return (
    <AppLayout activeTeamId={teamIdFromSearch} wide flush>
      <div className="flex min-h-0 flex-1 flex-col" style={{ fontFamily: GEIST_SANS_STACK }}>
        {/* Modern Studio-Style Tab Strip (matching API Client) */}
        <WorkbookTabStrip
          tabs={tabs}
          activeTabId={activeTabId}
          editingTabId={editingTabId}
          editTitleText={editTitleText}
          banner={banner}
          onSelectTab={switchTab}
          onCloseTab={closeTab}
          onNewTab={createNewTab}
          onStartRenameTab={startRenameTab}
          onSaveRenameTab={saveRenameTab}
          onCancelRenameTab={() => setEditingTabId(null)}
          onChangeEditTitleText={setEditTitleText}
        />

        {/* Workbook explorer and editor workspace */}
        <ResizablePanelGroup
          id="workbook-explorer-group"
          orientation="horizontal"
          resizeTargetMinimumSize={{ coarse: 28, fine: 14 }}
          className="min-h-0 flex-1 bg-canvas"
        >
          {/* Full-height workbook and database tree */}
          {schemaPanelOpen && (
            <>
              <ResizablePanel
                id="workbook-left-explorer"
                defaultSize="23%"
                minSize="17%"
                maxSize="38%"
              >
                <WorkbookExplorer
                  databases={databases}
                  connections={connections}
                  selectedDatabaseId={selectedDatabaseId}
                  onSelectDatabase={selectDatabaseForActiveTab}
                  onOpenAttachDialog={() => setDbDialogOpen(true)}
                  onOpenCouchbaseDialog={(conn) => {
                    setEditingConnection(conn ?? null);
                    setCouchbaseDialogOpen(true);
                  }}
                  onOpenPostgresDialog={(conn) => openCommonDialog("postgres", conn)}
                  onOpenOracleDialog={(conn) => openCommonDialog("oracle", conn)}
                  onOpenMysqlDialog={(conn) => openCommonDialog("mysql", conn)}
                  onOpenMariadbDialog={(conn) => openCommonDialog("mariadb", conn)}
                  onOpenMssqlDialog={(conn) => openCommonDialog("mssql", conn)}
                  onOpenDropzoneDialog={() => setDropzoneOpen(true)}
                  schemaRevision={schemaRevision}
                  selectedTable={selectedTable}
                  onSelectTable={setSelectedTable}
                  onPreviewTable={onPreviewTable}
                  onCountTable={onCountTable}
                  onPickColumn={onPickColumn}
                  tabs={tabs}
                  activeTabId={activeTabId}
                  onSelectTab={switchTab}
                  onCreateWorkbook={createNewTab}
                  scripts={scripts}
                  onLoadScript={loadScript}
                  storageQuota={storageQuota}
                  onOpenStorageManager={() => setStorageManagerOpen(true)}
                  onDeleteDatabase={handleDeleteDatabase}
                  onDeleteConnection={handleDeleteConnection}
                  onConnectionChanged={refreshConnections}
                />
              </ResizablePanel>
              <ResizableHandle withHandle />
            </>
          )}

          {/* CENTER: WORKSPACE EDITOR CELL + RESULTS */}
          <ResizablePanel
            id="workbook-main-canvas"
            defaultSize={
              schemaPanelOpen ? (analyticsOpen ? "55%" : "77%") : analyticsOpen ? "78%" : "100%"
            }
            minSize="35%"
          >
            <ResizablePanelGroup
              id="workbook-editor-stack"
              orientation="vertical"
              resizeTargetMinimumSize={{ coarse: 28, fine: 14 }}
              className="h-full"
            >
              {/* Top: Cell Toolbar + Editor */}
              <ResizablePanel
                id="workbook-sql-cell"
                defaultSize={activeTab.isMaximized || !showResults ? "100%" : "58%"}
                minSize="25%"
              >
                <div className="flex h-full min-h-0 flex-col">
                  {/* CELL TOOLBAR - MATCHES USER'S REFERENCE */}
                  <CellToolbar
                    databases={databases}
                    connections={connections}
                    selectedDatabaseId={selectedDatabaseId}
                    onSelectDatabase={selectDatabaseForActiveTab}
                    dialect={activeTab.dialect}
                    onSelectDialect={(d) => {
                      updateActiveTab({ dialect: d });
                      setActiveSqlDialect(d);
                    }}
                    onOpenAttachDialog={() => setDbDialogOpen(true)}
                    onOpenCouchbaseDialog={() => {
                      setEditingConnection(null);
                      setCouchbaseDialogOpen(true);
                    }}
                    onOpenPostgresDialog={() => openCommonDialog("postgres")}
                    onOpenOracleDialog={() => openCommonDialog("oracle")}
                    onOpenMysqlDialog={() => openCommonDialog("mysql")}
                    onOpenMariadbDialog={() => openCommonDialog("mariadb")}
                    onOpenMssqlDialog={() => openCommonDialog("mssql")}
                    onOpenDropzone={() => setDropzoneOpen(true)}
                    onRunQuery={() => void runSelection()}
                    onRunSelection={runSelection}
                    onCancelQuery={cancelQuery}
                    onFormatSql={formatSql}
                    onClearSql={clearSql}
                    hasSelection={true}
                    running={activeTab.running}
                    isMaximized={activeTab.isMaximized}
                    onToggleMaximize={() =>
                      updateActiveTab({ isMaximized: !activeTab.isMaximized })
                    }
                    analyticsOpen={analyticsOpen}
                    onToggleAnalytics={() => setAnalyticsOpen((o) => !o)}
                    onSaveScript={() => void saveScript()}
                    scripts={scripts}
                    onLoadScript={loadScript}
                    onLoadExampleSeed={() => {
                      if (selectedDatabaseId) void applyExampleSeed(selectedDatabaseId);
                    }}
                    onCopySql={() => {
                      const val = editorRef.current?.getValue() ?? activeTab.sql;
                      void copyToClipboard(val);
                    }}
                    rowLimit={rowLimit}
                    onRowLimitChange={handleRowLimitChange}
                  />

                  {/* Monaco Editor */}
                  <div className="flex-1 min-h-0 flex flex-col">
                    {selectedDatabaseId?.startsWith("ephemeral-") && (
                      <div className="flex items-center justify-between border-b border-indigo-500/20 bg-indigo-500/5 px-10 py-4 text-[11px] text-indigo-400">
                        <span className="flex items-center gap-6">
                          <Zap className="size-12 shrink-0" />
                          <span>
                            <strong>In-Memory Session:</strong> Queries execute locally in
                            WebAssembly RAM. Zero server upload.
                          </span>
                        </span>
                        <span className="text-[10px] text-secondary">
                          Auto-cleared on browser tab close
                        </span>
                      </div>
                    )}
                    <div className="flex-1 min-h-0">
                      <SqlMonacoEditor
                        ref={editorRef}
                        value={activeTab.sql}
                        dialect={activeTab.dialect}
                        onChange={(sql) => updateActiveTab({ sql })}
                        onExecute={() => void runSelection()}
                      />
                    </div>
                  </div>
                </div>
              </ResizablePanel>

              {/* Bottom: Results Table */}
              {!activeTab.isMaximized && showResults ? (
                <>
                  <ResizableHandle withHandle />
                  <ResizablePanel id="workbook-results" defaultSize="42%" minSize="15%">
                    <div className="h-full min-h-0 overflow-hidden border-t border-line">
                      <WorkbookResultsPanel
                        result={activeTab.result}
                        error={activeTab.runError}
                        running={activeTab.running}
                        executedQuery={activeTab.sql}
                        onCancel={cancelQuery}
                        rowLimit={rowLimit}
                        onRowLimitChange={handleRowLimitChange}
                        onRerunQuery={(newLimit) => void runSelection(undefined, false, newLimit)}
                      />
                    </div>
                  </ResizablePanel>
                </>
              ) : null}
            </ResizablePanelGroup>
          </ResizablePanel>

          {/* RIGHT: ANALYTICS PANE SIDECAR */}
          {analyticsOpen && (
            <>
              <ResizableHandle withHandle />
              <ResizablePanel
                id="workbook-analytics-pane"
                defaultSize="22%"
                minSize="18%"
                maxSize="40%"
              >
                <AnalyticsPane
                  result={activeTab.result}
                  error={activeTab.runError}
                  running={activeTab.running}
                  databaseName={activeDbName}
                  engine={
                    isCouchbaseDatabase(selectedDatabaseId)
                      ? "Couchbase"
                      : selectedDatabaseId?.startsWith("ephemeral-duckdb")
                        ? "DuckDB (WASM)"
                        : selectedDatabaseId?.startsWith("ephemeral-")
                          ? "SQLite (WASM)"
                          : "SQLite"
                  }
                  onClose={() => setAnalyticsOpen(false)}
                />
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>

        {/* Private Database Attach / Create Dialog */}
        <PrivateDatabaseDialog
          isOpen={dbDialogOpen}
          onOpenChange={setDbDialogOpen}
          databases={databases}
          onDatabaseOpened={onDatabaseOpened}
          onDatabaseCreated={onDatabaseCreated}
          onOpenDropzone={() => setDropzoneOpen(true)}
          onNewCouchbase={() => {
            setEditingConnection(null);
            setCouchbaseDialogOpen(true);
          }}
        />

        {/* Couchbase Connection Dialog */}
        <CouchbaseConnectionDialog
          isOpen={couchbaseDialogOpen}
          onOpenChange={setCouchbaseDialogOpen}
          connection={editingConnection}
          onSaved={(saved) => {
            void refreshConnections().then(() => {
              selectDatabaseForActiveTab(saved.id);
            });
          }}
          onDeleted={(deletedId) => {
            void handleDeleteConnection(deletedId);
          }}
        />

        {/* Universal Common Database Connection Dialog (with SSH Tunnel Routing) */}
        <CommonConnectionDialog
          isOpen={commonDialogOpen}
          onOpenChange={setCommonDialogOpen}
          initialEngine={commonDialogEngine}
          connection={commonDialogConn}
          onSaved={(saved) => {
            void refreshConnections().then(() => {
              selectDatabaseForActiveTab(saved.id);
            });
          }}
        />

        {/* PostgreSQL Connection Dialog */}
        <PostgresConnectionDialog
          isOpen={postgresDialogOpen}
          onOpenChange={setPostgresDialogOpen}
          connection={editingPostgresConn}
          onSaved={(saved) => {
            void refreshConnections().then(() => {
              selectDatabaseForActiveTab(saved.id);
            });
          }}
        />

        {/* Oracle DB Connection Dialog */}
        <OracleConnectionDialog
          isOpen={oracleDialogOpen}
          onOpenChange={setOracleDialogOpen}
          connection={editingOracleConn}
          onSaved={(saved) => {
            void refreshConnections().then(() => {
              selectDatabaseForActiveTab(saved.id);
            });
          }}
        />

        {/* MySQL Connection Dialog */}
        <MysqlConnectionDialog
          isOpen={mysqlDialogOpen}
          onOpenChange={setMysqlDialogOpen}
          connection={editingMysqlConn}
          onSaved={(saved) => {
            void refreshConnections().then(() => {
              selectDatabaseForActiveTab(saved.id);
            });
          }}
        />

        {/* MariaDB Connection Dialog */}
        <MariadbConnectionDialog
          isOpen={mariadbDialogOpen}
          onOpenChange={setMariadbDialogOpen}
          connection={editingMariadbConn}
          onSaved={(saved) => {
            void refreshConnections().then(() => {
              selectDatabaseForActiveTab(saved.id);
            });
          }}
        />

        {/* MSSQL Connection Dialog */}
        <MssqlConnectionDialog
          isOpen={mssqlDialogOpen}
          onOpenChange={setMssqlDialogOpen}
          connection={editingMssqlConn}
          onSaved={(saved) => {
            void refreshConnections().then(() => {
              selectDatabaseForActiveTab(saved.id);
            });
          }}
        />

        {/* In-Browser Dropzone Dialog */}
        <DropzoneDialog
          isOpen={dropzoneOpen}
          onOpenChange={setDropzoneOpen}
          onDatabaseOpened={selectDatabaseForActiveTab}
        />

        {/* User Storage & Quota Manager Dialog */}
        <UserStorageDialog
          isOpen={storageManagerOpen}
          onOpenChange={setStorageManagerOpen}
          storageQuota={storageQuota}
          databases={databases}
          onRefresh={refreshDatabases}
          onDeleteDatabase={handleDeleteDatabase}
        />

        {/* Heavy Query Warning Guard Dialog */}
        {heavyQueryGuard && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-16 backdrop-blur-xs">
            <div className="w-full max-w-lg rounded-xl border border-line bg-canvas p-18 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
              <div className="flex items-center gap-8 text-amber-500">
                <AlertTriangle className="size-18 shrink-0" />
                <h3 className="text-sm font-semibold text-primary">Heavy Query Warning</h3>
              </div>
              <p className="mt-8 text-[12px] leading-relaxed text-secondary">
                This statement generates an estimated{" "}
                <strong className="text-primary font-mono">
                  {heavyQueryGuard.estimatedRows.toLocaleString()}
                </strong>{" "}
                rows. Executing very large queries in your personal database or in-browser engine
                may consume substantial memory or exceed personal storage quotas.
              </p>
              <div className="mt-8 rounded-lg border border-line bg-subtle/50 p-10 font-mono text-[11px] text-secondary">
                {heavyQueryGuard.reason}
              </div>

              <div className="mt-16 flex items-center justify-between border-t border-line/60 pt-12">
                <label className="flex items-center gap-6 text-[11px] text-secondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={skipHeavyGuard}
                    onChange={(e) => setSkipHeavyGuard(e.target.checked)}
                    className="rounded border-line"
                  />
                  <span>Don't warn me again this session</span>
                </label>

                <div className="flex items-center gap-8">
                  <button
                    type="button"
                    onClick={() => setHeavyQueryGuard(null)}
                    className="inline-flex h-30 items-center justify-center rounded-control border border-line px-10 text-[11px] text-secondary hover:bg-subtle hover:text-primary transition-colors"
                  >
                    Cancel
                  </button>
                  {heavyQueryGuard.suggestedSql && (
                    <button
                      type="button"
                      onClick={() => {
                        const sql = heavyQueryGuard.suggestedSql;
                        setHeavyQueryGuard(null);
                        void runQuery(sql, true);
                      }}
                      className="inline-flex h-30 items-center justify-center rounded-control border border-line bg-subtle px-10 text-[11px] font-medium text-primary hover:bg-subtle/80 transition-colors"
                    >
                      Run Sample (10K)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const sql = heavyQueryGuard.sql;
                      setHeavyQueryGuard(null);
                      void runQuery(sql, true);
                    }}
                    className="inline-flex h-30 items-center justify-center rounded-control bg-amber-600 px-12 text-[11px] font-medium text-white hover:bg-amber-700 transition-colors"
                  >
                    Run Full Query ({heavyQueryGuard.estimatedRows.toLocaleString()} rows)
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Quota Exceeded Toast Alert */}
        {storageToast && (
          <div className="fixed bottom-20 right-20 z-50 flex max-w-md items-start gap-12 rounded-xl border border-red-500/30 bg-canvas p-14 shadow-2xl animate-in slide-in-from-bottom-4">
            <div className="flex size-30 shrink-0 items-center justify-center rounded-lg bg-red-500/10 text-red-500">
              <AlertTriangle className="size-16" />
            </div>
            <div className="min-w-0 flex-1">
              <h5 className="text-[12px] font-semibold text-primary">
                Personal Storage Limit Reached
              </h5>
              <p className="mt-2 text-[11px] text-secondary leading-normal">{storageToast}</p>
              <div className="mt-8 flex items-center gap-8">
                <button
                  type="button"
                  onClick={() => {
                    setStorageToast(null);
                    setStorageManagerOpen(true);
                  }}
                  className="inline-flex h-24 items-center rounded-control bg-primary px-10 text-[11px] font-medium text-canvas hover:opacity-90"
                >
                  Manage Storage Space
                </button>
                <button
                  type="button"
                  onClick={() => setStorageToast(null)}
                  className="text-[11px] text-secondary hover:text-primary"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppLayout>
  );
}

interface WorkbookTabStripProps {
  tabs: WorkbookTab[];
  activeTabId: string;
  editingTabId: string | null;
  editTitleText: string;
  banner?: string | null;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string, e?: React.MouseEvent) => void;
  onNewTab: () => void;
  onStartRenameTab: (tab: WorkbookTab, e: React.MouseEvent) => void;
  onSaveRenameTab: (id: string) => void;
  onCancelRenameTab: () => void;
  onChangeEditTitleText: (text: string) => void;
}

function WorkbookTabStrip({
  tabs,
  activeTabId,
  editingTabId,
  editTitleText,
  banner,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onStartRenameTab,
  onSaveRenameTab,
  onCancelRenameTab,
  onChangeEditTitleText,
}: WorkbookTabStripProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const checkScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    checkScroll();
    window.addEventListener("resize", checkScroll);
    return () => window.removeEventListener("resize", checkScroll);
  }, [checkScroll, tabs]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const activeEl = el.querySelector('[aria-selected="true"]') as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
    setTimeout(checkScroll, 150);
  }, [activeTabId, checkScroll]);

  const handleWheel = (e: React.WheelEvent) => {
    if (e.deltaY !== 0 && scrollRef.current) {
      e.preventDefault();
      scrollRef.current.scrollLeft += e.deltaY;
      checkScroll();
    }
  };

  const scrollBy = (offset: number) => {
    if (scrollRef.current) {
      scrollRef.current.scrollBy({ left: offset, behavior: "smooth" });
      setTimeout(checkScroll, 200);
    }
  };

  return (
    <div className="relative flex h-34 shrink-0 items-center border-b border-line bg-subtle/30 overflow-hidden">
      {canScrollLeft && (
        <button
          type="button"
          onClick={() => scrollBy(-180)}
          className="absolute left-0 top-0 bottom-0 z-10 flex w-22 items-center justify-center bg-canvas/90 backdrop-blur-xs text-secondary hover:text-primary border-r border-line shadow-xs"
          title="Scroll left"
        >
          <ChevronLeft className="size-13" />
        </button>
      )}

      <div
        ref={scrollRef}
        onScroll={checkScroll}
        onWheel={handleWheel}
        className={cn(
          "flex h-full min-w-0 flex-1 items-stretch overflow-x-auto no-scrollbar",
          canScrollLeft && "pl-22",
          canScrollRight && "pr-22",
        )}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const isEditing = editingTabId === tab.id;
          const dialectLabel =
            tab.dialect === "couchbase"
              ? "N1QL"
              : tab.dialect && tab.dialect !== "all"
                ? tab.dialect.slice(0, 3).toUpperCase()
                : "SQL";

          return (
            <div
              key={tab.id}
              role="tab"
              tabIndex={0}
              aria-selected={isActive}
              onClick={() => onSelectTab(tab.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") onSelectTab(tab.id);
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tab.id, e);
                }
              }}
              className={cn(
                "group relative flex max-w-220 min-w-110 shrink-0 cursor-pointer select-none items-center gap-6 border-r border-line px-10 text-caption transition-colors",
                isActive
                  ? "bg-canvas text-primary font-medium after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-primary"
                  : "text-secondary hover:bg-canvas/50 hover:text-primary",
              )}
              title={tab.title}
            >
              <span
                className={cn(
                  "font-mono text-[10px] font-bold shrink-0",
                  isActive ? "text-indigo-400" : "text-secondary/60",
                )}
              >
                {dialectLabel}
              </span>

              {isEditing ? (
                <div
                  className="flex items-center gap-4 flex-1 min-w-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="text"
                    value={editTitleText}
                    onChange={(e) => onChangeEditTitleText(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") onSaveRenameTab(tab.id);
                      if (e.key === "Escape") onCancelRenameTab();
                    }}
                    autoFocus
                    className="h-20 w-80 rounded-control border border-line-focus bg-field px-4 font-sans text-[11px] text-primary outline-none"
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSaveRenameTab(tab.id);
                    }}
                    className="text-secondary hover:text-primary"
                    title="Save title"
                  >
                    <Check className="size-11" />
                  </button>
                </div>
              ) : (
                <>
                  <span
                    className="min-w-0 flex-1 truncate font-sans text-[12px]"
                    onDoubleClick={(e) => onStartRenameTab(tab, e)}
                    title="Double click to rename"
                  >
                    {tab.title}
                  </span>

                  {tab.running && (
                    <span
                      className="size-6 shrink-0 animate-pulse rounded-full bg-action"
                      title="Running query…"
                    />
                  )}

                  {isActive && (
                    <button
                      type="button"
                      onClick={(e) => onStartRenameTab(tab, e)}
                      className="opacity-0 group-hover:opacity-100 text-secondary hover:text-primary transition-opacity"
                      title="Rename query"
                    >
                      <Pencil className="size-10" />
                    </button>
                  )}

                  {tabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(tab.id, e);
                      }}
                      className="relative flex size-18 shrink-0 items-center justify-center rounded-control hover:bg-subtle hover:text-primary text-secondary transition-colors"
                      title="Close tab"
                      aria-label={`Close ${tab.title}`}
                    >
                      <X
                        className={cn(
                          "size-12",
                          isActive ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                        )}
                      />
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {canScrollRight && (
        <button
          type="button"
          onClick={() => scrollBy(180)}
          className="absolute right-32 top-0 bottom-0 z-10 flex w-22 items-center justify-center bg-canvas/90 backdrop-blur-xs text-secondary hover:text-primary border-l border-line shadow-xs"
          title="Scroll right"
        >
          <ChevronRight className="size-13" />
        </button>
      )}

      <button
        type="button"
        onClick={onNewTab}
        className="flex h-full w-32 shrink-0 items-center justify-center border-r border-line bg-subtle/20 text-secondary hover:bg-canvas hover:text-primary transition-colors"
        title="New query tab (Ctrl+N)"
        aria-label="New query tab"
      >
        <Plus className="size-13" />
      </button>

      <div className="flex h-full shrink-0 items-center gap-10 px-12 ml-auto">
        <FontSettingsButton className="h-24 px-2" />
        {banner && (
          <p className="hidden truncate text-caption text-secondary lg:block" role="status">
            {banner}
          </p>
        )}
        <span className="hidden text-caption text-secondary/60 xl:block font-mono text-[11px]">
          Ctrl+↵ to run
        </span>
      </div>
    </div>
  );
}
