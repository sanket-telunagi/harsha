import { LayoutTemplate, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { UiSdkModal } from "@/components/ui-sdk/dialog";
import {
  UiSdkTabs,
  UiSdkTabsIndicator,
  UiSdkTabsList,
  UiSdkTabsPanel,
  UiSdkTabsTab,
} from "@/components/ui-sdk/tabs";
import { STARTER_TEMPLATES } from "../templates/starter-templates";
import type { EmailPuckData, EmailTemplateSpec } from "../types";

export interface TemplatePickerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  savedTemplates: EmailTemplateSpec[];
  onSelectStarter: (name: string, data: EmailPuckData) => void;
  onSelectSaved: (template: EmailTemplateSpec) => void;
  onDeleteSaved: (templateId: string) => Promise<void>;
}

export function TemplatePickerModal({
  open,
  onOpenChange,
  savedTemplates,
  onSelectStarter,
  onSelectSaved,
  onDeleteSaved,
}: TemplatePickerModalProps) {
  const [tab, setTab] = useState<"starter" | "saved">("starter");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteSaved(id);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <UiSdkModal
      open={open}
      onOpenChange={onOpenChange}
      title="Email Templates Library"
      description="Choose a prebuilt starter template or load one of your saved templates."
      className="max-w-4xl h-[78vh]"
    >
      <div className="flex h-full flex-col bg-canvas">
        <div className="flex items-center justify-between border-b border-line px-20 py-14">
          <div className="flex items-center gap-10">
            <div className="flex size-32 items-center justify-center rounded-xl bg-subtle text-primary">
              <LayoutTemplate className="size-16" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-primary">Email Templates Library</h2>
              <p className="text-xs text-secondary">
                Prebuilt Outlook-safe layouts and your saved data report templates
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => onOpenChange(false)}
            aria-label="Close"
          >
            <X className="size-16" />
          </Button>
        </div>

        <UiSdkTabs
          value={tab}
          onValueChange={(v) => setTab(v as "starter" | "saved")}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="border-b border-line px-20 py-8">
            <UiSdkTabsList className="relative inline-flex gap-2 rounded-md border border-line bg-subtle p-[3px]">
              <UiSdkTabsIndicator className="pointer-events-none absolute top-[var(--active-tab-top)] left-[var(--active-tab-left)] z-0 h-[var(--active-tab-height)] w-[var(--active-tab-width)] rounded-[4px] border border-line/80 bg-field shadow-xs transition-[left,width,top,height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
              <UiSdkTabsTab value="starter" className="relative z-10 cursor-pointer rounded-[4px] px-12 py-4 text-caption font-medium text-secondary transition-colors hover:text-primary data-[active]:text-primary">
                Prebuilt Starters ({STARTER_TEMPLATES.length})
              </UiSdkTabsTab>
              <UiSdkTabsTab value="saved" className="relative z-10 cursor-pointer rounded-[4px] px-12 py-4 text-caption font-medium text-secondary transition-colors hover:text-primary data-[active]:text-primary">
                Saved Templates ({savedTemplates.length})
              </UiSdkTabsTab>
            </UiSdkTabsList>
          </div>

          <UiSdkTabsPanel value="starter" className="min-h-0 flex-1 overflow-y-auto p-20">
            <div className="grid grid-cols-1 gap-14 sm:grid-cols-2">
              {STARTER_TEMPLATES.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-col justify-between rounded-2xl border border-line bg-canvas p-16 transition-colors hover:border-line-focus"
                >
                  <div>
                    <div className="flex items-center justify-between gap-8">
                      <h3 className="text-sm font-semibold text-primary">{tpl.name}</h3>
                      <span className="rounded-full bg-subtle px-8 py-2 text-[11px] font-medium text-secondary">
                        {tpl.badge}
                      </span>
                    </div>
                    <p className="mt-6 text-xs leading-relaxed text-secondary">{tpl.description}</p>
                  </div>
                  <div className="mt-14 flex justify-end">
                    <Button
                      size="sm"
                      onClick={() => {
                        onSelectStarter(tpl.name, structuredClone(tpl.data));
                        onOpenChange(false);
                      }}
                    >
                      <Plus className="size-14" />
                      Use Template
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </UiSdkTabsPanel>

          <UiSdkTabsPanel value="saved" className="min-h-0 flex-1 overflow-y-auto p-20">
            {savedTemplates.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line p-32 text-center">
                <p className="text-sm font-medium text-primary">No saved templates yet</p>
                <p className="mt-4 text-xs text-secondary">
                  Customize any starter template and click Save in the top toolbar.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-14 sm:grid-cols-2">
                {savedTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="flex flex-col justify-between rounded-2xl border border-line bg-canvas p-16"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-8">
                        <h3 className="truncate text-sm font-semibold text-primary">{tpl.name}</h3>
                        {tpl.default_table_ref ? (
                          <span className="shrink-0 rounded-full bg-subtle px-8 py-2 text-[11px] text-secondary">
                            Table: {tpl.default_table_ref}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-6 text-xs text-secondary">
                        {tpl.description || "Saved email template"}
                      </p>
                    </div>
                    <div className="mt-14 flex items-center justify-between gap-8">
                      <Button
                        size="xs"
                        variant="destructive"
                        disabled={deletingId === tpl.id}
                        onClick={() => void handleDelete(tpl.id)}
                      >
                        <Trash2 className="size-12" />
                        Delete
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          onSelectSaved(tpl);
                          onOpenChange(false);
                        }}
                      >
                        Load Template
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </UiSdkTabsPanel>
        </UiSdkTabs>
      </div>
    </UiSdkModal>
  );
}
