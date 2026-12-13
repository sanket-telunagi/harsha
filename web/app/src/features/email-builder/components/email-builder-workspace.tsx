import { type Overrides, Puck, usePuck } from "@puckeditor/core";
import "@puckeditor/core/puck.css";
import { Eye, LayoutTemplate, Monitor, Redo2, Save, Smartphone, Undo2 } from "lucide-react";
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { type ServerTableSpec, tablesApi } from "@/features/tables/tables-api";
import { emailTemplatesApi } from "../api";
import { emailPuckConfig } from "../config/puck-config";
import { EmailBuilderDataContext } from "../context/email-data-context";
import { STARTER_TEMPLATES } from "../templates/starter-templates";
import type { EmailPuckData, EmailTemplateSpec } from "../types";
import { CustomGalleryDrawer } from "./gallery-drawer";
import { CustomPropertyInspector, CustomTextField } from "./property-inspector";

const EmailPreviewModal = lazy(() =>
  import("./email-preview-modal").then((m) => ({ default: m.EmailPreviewModal })),
);
const TemplatePickerModal = lazy(() =>
  import("./template-picker-modal").then((m) => ({ default: m.TemplatePickerModal })),
);

const DEFAULT_TEMPLATE = STARTER_TEMPLATES[0]!;
const PUCK_IFRAME = { enabled: false } as const;
const PUCK_VIEWPORTS = [
  { width: 640, height: "auto" as const, label: "Desktop (640px)", icon: "Monitor" as const },
  { width: 375, height: "auto" as const, label: "Mobile (375px)", icon: "Smartphone" as const },
];

interface ToolbarContextValue {
  templateName: string;
  onTemplateNameChange: (name: string) => void;
  tables: ServerTableSpec[];
  activeTableRef: string;
  onActiveTableRefChange: (ref: string) => void;
  onOpenTemplates: () => void;
  onSave: (currentData: EmailPuckData) => Promise<void>;
  saving: boolean;
  onOpenPreview: (currentData: EmailPuckData) => void;
}

const ToolbarContext = createContext<ToolbarContextValue | null>(null);

function CustomToolbarHeader() {
  const ctx = useContext(ToolbarContext);
  const { appState, dispatch, history } = usePuck();
  const activeViewport = Number(appState.ui.viewports?.current?.width ?? 640);
  if (!ctx) return null;

  return (
    <header className="flex h-42 w-full min-w-0 flex-nowrap items-center justify-between gap-8 overflow-x-auto border-b border-line bg-canvas px-10 py-4">
      <div className="flex min-w-0 flex-nowrap items-center gap-6">
        <Button
          size="xs"
          variant="outline"
          className="h-28 shrink-0 px-8"
          onClick={ctx.onOpenTemplates}
        >
          <LayoutTemplate className="size-13" />
          Templates
        </Button>

        <Input
          value={ctx.templateName}
          onChange={(e) => ctx.onTemplateNameChange(e.target.value)}
          placeholder="Template name..."
          aria-label="Email template name"
          className="h-28 !w-[168px] shrink-0 px-8 py-0 text-xs font-medium"
        />

        <select
          value={ctx.activeTableRef}
          onChange={(e) => ctx.onActiveTableRefChange(e.target.value)}
          aria-label="Active collected data table"
          className="h-28 w-[160px] shrink-0 truncate rounded-md border border-input bg-field px-8 text-xs text-foreground"
        >
          <option value="">Sample data (no table)</option>
          {ctx.tables.map((t) => (
            <option key={t.id} value={t.name}>
              Data: {t.name} ({t.rows.length})
            </option>
          ))}
        </select>
      </div>

      <div className="flex shrink-0 flex-nowrap items-center gap-6">
        <div className="inline-flex h-28 items-center gap-2 rounded-md border border-line bg-subtle/60 px-2">
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={!history.hasPast}
            onClick={() => history.back()}
            title="Undo"
            aria-label="Undo"
          >
            <Undo2 className="size-13" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={!history.hasFuture}
            onClick={() => history.forward()}
            title="Redo"
            aria-label="Redo"
          >
            <Redo2 className="size-13" />
          </Button>
        </div>

        <div className="inline-flex h-28 items-center gap-2 rounded-md border border-line bg-subtle/60 px-2">
          <Button
            size="icon-xs"
            variant={activeViewport >= 600 ? "secondary" : "ghost"}
            onClick={() =>
              dispatch({
                type: "setUi",
                ui: {
                  viewports: {
                    current: { width: 640, height: "auto" },
                    controlsVisible: true,
                    options: [],
                  },
                },
              })
            }
            title="Desktop Email (640px)"
            aria-label="Desktop Email viewport"
          >
            <Monitor className="size-13" />
          </Button>
          <Button
            size="icon-xs"
            variant={activeViewport < 600 ? "secondary" : "ghost"}
            onClick={() =>
              dispatch({
                type: "setUi",
                ui: {
                  viewports: {
                    current: { width: 375, height: "auto" },
                    controlsVisible: true,
                    options: [],
                  },
                },
              })
            }
            title="Mobile Email (375px)"
            aria-label="Mobile Email viewport"
          >
            <Smartphone className="size-13" />
          </Button>
        </div>

        <Button
          size="xs"
          variant="outline"
          className="h-28 shrink-0 px-8"
          disabled={ctx.saving}
          onClick={() => void ctx.onSave(appState.data as EmailPuckData)}
        >
          <Save className="size-13" />
          {ctx.saving ? "Saving..." : "Save"}
        </Button>

        <Button
          size="xs"
          className="h-28 shrink-0 px-10"
          onClick={() => ctx.onOpenPreview(appState.data as EmailPuckData)}
        >
          <Eye className="size-13" />
          Preview &amp; Send
        </Button>
      </div>
    </header>
  );
}

const PUCK_OVERRIDES: Partial<Overrides> = {
  header: () => <CustomToolbarHeader />,
  drawer: () => <CustomGalleryDrawer />,
  fields: ({ children }) => <CustomPropertyInspector>{children}</CustomPropertyInspector>,
  fieldTypes: {
    text: ({ field, name, value, onChange }) => (
      <CustomTextField
        field={field}
        name={name}
        value={typeof value === "string" ? value : ""}
        onChange={onChange}
      />
    ),
  },
};

export function EmailBuilderWorkspace() {
  const [editorKey, setEditorKey] = useState(1);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState(DEFAULT_TEMPLATE.name);
  const [puckData, setPuckData] = useState<EmailPuckData>(() =>
    structuredClone(DEFAULT_TEMPLATE.data),
  );
  const [previewData, setPreviewData] = useState<EmailPuckData>(puckData);
  const latestDataRef = useRef<EmailPuckData>(puckData);

  const [tables, setTables] = useState<ServerTableSpec[]>([]);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [activeTableRef, setActiveTableRef] = useState("");
  const [savedTemplates, setSavedTemplates] = useState<EmailTemplateSpec[]>([]);

  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadWorkspaceData = useCallback(async () => {
    setTablesLoading(true);
    try {
      const [tbls, tpls] = await Promise.all([
        tablesApi.list().catch(() => [] as ServerTableSpec[]),
        emailTemplatesApi.list().catch(() => [] as EmailTemplateSpec[]),
      ]);
      setTables(tbls);
      setSavedTemplates(tpls);
      if (tbls[0]) {
        const firstName = tbls[0].name;
        setActiveTableRef((prev) => prev || firstName);
      }
    } finally {
      setTablesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const handleSave = useCallback(
    async (currentData: EmailPuckData) => {
      const trimmed = templateName.trim() || "Untitled Email Template";
      setSaving(true);
      try {
        const saved = await emailTemplatesApi.upsert({
          id: templateId,
          name: trimmed,
          puck_data: currentData,
          default_table_ref: activeTableRef || null,
        });
        setTemplateId(saved.id);
        setTemplateName(saved.name);
        latestDataRef.current = currentData;
        setSavedTemplates((prev) => {
          const rest = prev.filter((item) => item.id !== saved.id);
          return [saved, ...rest];
        });
        toast.success(`Saved template "${saved.name}"`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not save template.");
      } finally {
        setSaving(false);
      }
    },
    [templateId, templateName, activeTableRef],
  );

  const handleOpenTemplates = useCallback(() => setTemplatesOpen(true), []);
  const handleOpenPreview = useCallback((data: EmailPuckData) => {
    latestDataRef.current = data;
    setPreviewData(data);
    setPreviewOpen(true);
  }, []);

  const handleSelectStarter = useCallback((name: string, data: EmailPuckData) => {
    setTemplateId(null);
    setTemplateName(name);
    latestDataRef.current = data;
    setPuckData(data);
    setEditorKey((k) => k + 1);
  }, []);

  const handleSelectSaved = useCallback((tpl: EmailTemplateSpec) => {
    const cloned = structuredClone(tpl.puck_data);
    setTemplateId(tpl.id);
    setTemplateName(tpl.name);
    latestDataRef.current = cloned;
    setPuckData(cloned);
    if (tpl.default_table_ref) {
      setActiveTableRef(tpl.default_table_ref);
    }
    setEditorKey((k) => k + 1);
  }, []);

  const handleDeleteSaved = useCallback(
    async (id: string) => {
      try {
        await emailTemplatesApi.remove(id);
        setSavedTemplates((prev) => prev.filter((t) => t.id !== id));
        if (templateId === id) {
          setTemplateId(null);
        }
        toast.success("Template deleted");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Delete failed.");
      }
    },
    [templateId],
  );

  const dataCtxValue = useMemo(
    () => ({
      tables,
      activeTableRef,
      tablesLoading,
      refreshTables: loadWorkspaceData,
    }),
    [tables, activeTableRef, tablesLoading, loadWorkspaceData],
  );

  const toolbarCtxValue = useMemo(
    () => ({
      templateName,
      onTemplateNameChange: setTemplateName,
      tables,
      activeTableRef,
      onActiveTableRefChange: setActiveTableRef,
      onOpenTemplates: handleOpenTemplates,
      onSave: handleSave,
      saving,
      onOpenPreview: handleOpenPreview,
    }),
    [
      templateName,
      tables,
      activeTableRef,
      handleOpenTemplates,
      handleSave,
      saving,
      handleOpenPreview,
    ],
  );

  return (
    <EmailBuilderDataContext.Provider value={dataCtxValue}>
      <ToolbarContext.Provider value={toolbarCtxValue}>
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas">
          <Puck
            key={editorKey}
            config={emailPuckConfig}
            data={puckData}
            onChange={(nextData) => {
              latestDataRef.current = nextData as EmailPuckData;
            }}
            iframe={PUCK_IFRAME}
            height="100%"
            viewports={PUCK_VIEWPORTS}
            overrides={PUCK_OVERRIDES}
          />
        </div>
      </ToolbarContext.Provider>

      {templatesOpen ? (
        <Suspense fallback={null}>
          <TemplatePickerModal
            open={templatesOpen}
            onOpenChange={setTemplatesOpen}
            savedTemplates={savedTemplates}
            onSelectStarter={handleSelectStarter}
            onSelectSaved={handleSelectSaved}
            onDeleteSaved={handleDeleteSaved}
          />
        </Suspense>
      ) : null}

      {previewOpen ? (
        <Suspense fallback={null}>
          <EmailPreviewModal
            open={previewOpen}
            onOpenChange={setPreviewOpen}
            puckData={previewData}
            tables={tables}
            initialTableRef={activeTableRef}
            templateId={templateId}
          />
        </Suspense>
      ) : null}
    </EmailBuilderDataContext.Provider>
  );
}
