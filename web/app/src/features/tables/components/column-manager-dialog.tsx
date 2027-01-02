import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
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
import { Switch } from "@/components/ui/switch";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import { useDarkMode } from "@/lib/use-dark-mode";
import type { SequenceSpec } from "../sequences-api";
import type { ColumnConfig, ColumnType, SelectOption, TableColumn } from "../types";
import {
  COLOR_PALETTE,
  getNextPaletteColor,
  getNotionPillStyles,
  getTagBadgeVariant,
} from "./color-utils";
import { PropertyTypeIcon } from "./property-icons";

export interface ColumnManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  column?: TableColumn | null;
  sequences?: SequenceSpec[];
  onSave: (column: TableColumn) => void;
}

const TYPE_OPTIONS: { type: ColumnType; label: string; desc: string }[] = [
  { type: "text", label: "Text", desc: "Titles, descriptions, notes" },
  { type: "number", label: "Number", desc: "Counts, currency, metrics" },
  { type: "select", label: "Select", desc: "Single tag or category" },
  { type: "multiSelect", label: "Multi-select", desc: "Multiple colored tags" },
  { type: "status", label: "Status", desc: "To-do, In progress, Done" },
  { type: "sequence", label: "Sequence ID", desc: "Atomic auto-ID from Sequence Pool" },
  { type: "date", label: "Date", desc: "Calendar dates & deadlines" },
  { type: "checkbox", label: "Checkbox", desc: "Boolean true/false toggle" },
  { type: "progress", label: "Progress", desc: "0-100% completion bar" },
  { type: "rating", label: "Rating", desc: "1-5 star score" },
  { type: "person", label: "Person", desc: "Owner or assignee avatar" },
  { type: "url", label: "URL", desc: "External links & endpoints" },
  { type: "email", label: "Email", desc: "Contact mailto link" },
  { type: "json", label: "JSON", desc: "Structured payload inspector" },
];

export function ColumnManagerDialog({
  open,
  onOpenChange,
  column,
  sequences = [],
  onSave,
}: ColumnManagerDialogProps) {
  const isDark = useDarkMode();
  const isEditing = Boolean(column?.id);
  const [name, setName] = useState("");
  const [type, setType] = useState<ColumnType>("text");
  const [options, setOptions] = useState<SelectOption[]>([]);
  const [config, setConfig] = useState<ColumnConfig>({});
  const [newOptionLabel, setNewOptionLabel] = useState("");
  const [newOptionColor, setNewOptionColor] = useState<string>("blue");

  useEffect(() => {
    if (!open) return;
    setName(column?.name ?? "");
    const nextType = column?.type ?? "text";
    setType(nextType);
    setOptions(
      column?.options ??
        (nextType === "status"
          ? [
              { id: "st_todo", label: "Not started", color: "gray", group: "todo" },
              { id: "st_prog", label: "In progress", color: "blue", group: "in_progress" },
              { id: "st_done", label: "Done", color: "green", group: "complete" },
            ]
          : []),
    );
    setConfig(column?.config ?? {});
    setNewOptionLabel("");
    setNewOptionColor(getNextPaletteColor(column?.options?.length ?? 0));
  }, [open, column]);

  const handleTypeSelect = (nextType: ColumnType) => {
    setType(nextType);
    if (nextType === "status" && options.length === 0) {
      setOptions([
        { id: "st_todo", label: "Not started", color: "gray", group: "todo" },
        { id: "st_prog", label: "In progress", color: "blue", group: "in_progress" },
        { id: "st_done", label: "Done", color: "green", group: "complete" },
      ]);
    }
    if (nextType === "sequence") {
      setConfig((prev) => ({
        ...prev,
        sequenceName: prev.sequenceName ?? sequences[0]?.name ?? "",
        autoGenerate: prev.autoGenerate ?? true,
      }));
    }
  };

  const handleAddOption = () => {
    if (!newOptionLabel.trim()) return;
    setOptions((prev) => [
      ...prev,
      {
        id: `opt_${Date.now()}`,
        label: newOptionLabel.trim(),
        color: newOptionColor,
        ...(type === "status" ? { group: "in_progress" } : {}),
      },
    ]);
    setNewOptionLabel("");
    setNewOptionColor(getNextPaletteColor(options.length + 1));
  };

  const handleSave = () => {
    if (!name.trim()) return;
    const col: TableColumn = {
      id: column?.id || `col_${Date.now()}`,
      name: name.trim(),
      type,
      width: column?.width ?? (type === "multiSelect" ? 210 : 170),
      options: type === "select" || type === "multiSelect" || type === "status" ? options : undefined,
      config:
        type === "sequence" || type === "progress" || type === "rating" || type === "number"
          ? config
          : undefined,
    };
    onSave(col);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[600px]">
        <DialogHeader>
          <DialogTitle>{isEditing ? `Edit "${column?.name}"` : "New Property"}</DialogTitle>
          <DialogDescription>
            Choose a Notion property type, colors, or bind this column to an atomic Sequence Pool.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-14 py-8 max-h-[65vh] overflow-y-auto pr-4">
          <div className="flex flex-col gap-4">
            <label className="text-caption font-medium text-secondary">Property Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Order ID, Priority, Progress, Assignee"
              className="h-34 w-full rounded-md border border-line bg-canvas px-10 text-label text-primary outline-none focus:border-[#2383e2]"
              autoFocus
            />
          </div>

          <div className="flex flex-col gap-6">
            <label className="text-caption font-medium text-secondary">Property Type</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-6">
              {TYPE_OPTIONS.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  onClick={() => handleTypeSelect(item.type)}
                  className={`flex flex-col rounded-lg border p-8 text-left transition-[color,background-color,border-color,opacity,transform] cursor-pointer ${
                    type === item.type
                      ? "border-[#2383e2] bg-[#2383e2]/8 ring-1 ring-[#2383e2]/40"
                      : "border-line bg-canvas hover:bg-subtle/50"
                  }`}
                >
                  <div className="flex items-center gap-6 text-caption font-semibold text-primary">
                    <PropertyTypeIcon
                      type={item.type}
                      className={`size-13 ${type === item.type ? "text-[#2383e2]" : "text-secondary"}`}
                    />
                    <span>{item.label}</span>
                  </div>
                  <span className="mt-3 text-[11px] text-secondary leading-tight">{item.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {type === "sequence" && (
            <div className="flex flex-col gap-10 rounded-lg border border-sky-500/30 bg-sky-500/6 p-12">
              <div className="flex flex-col gap-4">
                <label className="text-caption font-semibold text-primary">
                  Linked Sequence Pool
                </label>
                <UiSdkSelect
                  value={config.sequenceName ?? ""}
                  onValueChange={(val) => setConfig((c) => ({ ...c, sequenceName: val }))}
                  placeholder="Select a sequence..."
                >
                  <UiSdkSelectTrigger>
                    <UiSdkSelectValue placeholder="Choose sequence..." />
                  </UiSdkSelectTrigger>
                  <UiSdkSelectContent>
                    {sequences.map((seq) => (
                      <UiSdkSelectItem key={seq.id} value={seq.name}>
                        {seq.name} ({seq.format_template})
                      </UiSdkSelectItem>
                    ))}
                  </UiSdkSelectContent>
                </UiSdkSelect>
                {sequences.length === 0 && (
                  <p className="text-[11px] text-secondary">
                    No sequences created yet — create one in the Sequences section to auto-generate IDs.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-8">
                <div>
                  <div className="text-caption font-medium text-primary">
                    Auto-allocate on new rows
                  </div>
                  <div className="text-[11px] text-secondary">
                    Automatically pulls the next atomic sequence value whenever a row is created.
                  </div>
                </div>
                <Switch
                  checked={config.autoGenerate ?? true}
                  onCheckedChange={(v) => setConfig((c) => ({ ...c, autoGenerate: v }))}
                />
              </div>
            </div>
          )}

          {type === "number" && (
            <div className="flex items-center justify-between rounded-lg border border-line bg-subtle/30 p-10">
              <span className="text-caption font-medium text-primary">Number Format</span>
              <div className="flex items-center gap-4">
                {(["number", "currency", "percent"] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, numberFormat: fmt }))}
                    className={`rounded-md px-8 py-4 text-eyebrow font-medium capitalize cursor-pointer ${
                      (config.numberFormat ?? "number") === fmt
                        ? "bg-action text-on-action"
                        : "bg-canvas border border-line text-secondary hover:text-primary"
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {type === "progress" && (
            <div className="flex items-center justify-between rounded-lg border border-line bg-subtle/30 p-10">
              <span className="text-caption font-medium text-primary">Bar Color</span>
              <div className="flex items-center gap-4">
                {COLOR_PALETTE.slice(0, 10).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, progressColor: c.id }))}
                    className={`size-16 rounded-full cursor-pointer ${c.dotColor} ${
                      (config.progressColor ?? "emerald") === c.id ? "ring-2 ring-primary scale-110" : ""
                    }`}
                  />
                ))}
              </div>
            </div>
          )}

          {(type === "select" || type === "multiSelect" || type === "status") && (
            <div className="rounded-lg border border-line bg-subtle/30 p-10 flex flex-col gap-8">
              <div className="text-caption font-medium text-secondary">
                Options ({options.length})
              </div>
              <div className="flex flex-wrap gap-6">
                {options.map((opt) => {
                  const notionStyle = getNotionPillStyles(opt.color, isDark);
                  return (
                    <Badge
                      key={opt.id}
                      variant={getTagBadgeVariant(opt.color, opt.label)}
                      size="md"
                      style={notionStyle}
                    >
                      <span className="size-6 rounded-full shrink-0 bg-current opacity-75" />
                      <span>{opt.label}</span>
                      <button
                        type="button"
                        onClick={() => setOptions((prev) => prev.filter((o) => o.id !== opt.id))}
                        className="opacity-70 hover:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="size-11" />
                      </button>
                    </Badge>
                  );
                })}
              </div>

              <div className="flex items-center gap-6">
                <input
                  type="text"
                  placeholder="Add option..."
                  value={newOptionLabel}
                  onChange={(e) => setNewOptionLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddOption();
                    }
                  }}
                  className="h-30 flex-1 rounded-md border border-line bg-canvas px-8 text-caption text-primary outline-none focus:border-[#2383e2]"
                />
                <Button variant="outline" size="xs" onClick={handleAddOption} disabled={!newOptionLabel.trim()}>
                  <Plus className="size-12" /> Add
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                {COLOR_PALETTE.filter((c) => c.id !== "gray" && c.id !== "slate")
                  .slice(0, 14)
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      title={c.label}
                      onClick={() => setNewOptionColor(c.id)}
                      className={`size-16 rounded-full cursor-pointer ${c.dotColor} ${
                        newOptionColor === c.id ? "ring-2 ring-primary scale-110" : "opacity-80 hover:opacity-100"
                      }`}
                    />
                  ))}
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-6">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleSave} disabled={!name.trim()}>
            {isEditing ? "Save Property" : "Create Property"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
