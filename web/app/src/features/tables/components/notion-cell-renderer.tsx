import {
  Check,
  ExternalLink,
  Hash,
  Mail,
  Plus,
  Sparkles,
  Star,
  User,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  UiSdkPopover,
  UiSdkPopoverContent,
  UiSdkPopoverTrigger,
} from "@/components/ui-sdk/popover";
import { toast } from "@/components/ui/toast";
import { useDarkMode } from "@/lib/use-dark-mode";
import { type SequenceSpec, sequencesApi } from "../sequences-api";
import type { BadgeColor, SelectOption, TableCellData, TableColumn } from "../types";
import {
  COLOR_PALETTE,
  getColorDef,
  getNextPaletteColor,
  getNotionPillStyles,
  getTagBadgeVariant,
  NOTION_COLORS,
} from "./color-utils";
import { JsonViewerDialog } from "./json-viewer-dialog";
import { NotionDatePicker } from "./notion-date-picker";

export interface NotionCellRendererProps {
  column: TableColumn;
  rowId: string;
  value: TableCellData;
  readOnly?: boolean;
  isDark?: boolean;
  sequences?: SequenceSpec[];
  onChange?: (val: TableCellData) => void;
  onUpdateColumn?: (column: TableColumn) => void;
}

function ColorSwatchBar({
  selectedColor,
  onSelectColor,
}: {
  selectedColor?: string;
  onSelectColor: (color: BadgeColor) => void;
}) {
  const colors = COLOR_PALETTE.filter((c) => c.id !== "gray" && c.id !== "slate").slice(0, 12);
  return (
    <div
      className="grid w-full min-w-0 grid-cols-6 justify-items-center gap-4 py-2"
      onClick={(e) => e.stopPropagation()}
    >
      {colors.map((c) => {
        const isSelected = selectedColor === c.id;
        return (
          <button
            key={c.id}
            type="button"
            title={c.label}
            onClick={() => onSelectColor(c.id)}
            className={`flex size-24 items-center justify-center rounded-full transition-colors cursor-pointer ${
              isSelected
                ? "ring-2 ring-primary"
                : "opacity-80 hover:opacity-100"
            }`}
          >
            <span className={`size-14 rounded-full ${c.dotColor}`} />
          </button>
        );
      })}
    </div>
  );
}

function OptionColorMenu({
  color,
  isDark,
  onChangeColor,
}: {
  color?: string;
  isDark: boolean;
  onChangeColor: (newColor: string) => void;
}) {
  const [customHex, setCustomHex] = useState(color?.startsWith("#") ? color : "");
  const notionStyle = getNotionPillStyles(color, isDark);
  const currentDef = getColorDef(color);

  return (
    <UiSdkPopover>
      <UiSdkPopoverTrigger
        onClick={(e) => e.stopPropagation()}
        className="flex size-18 items-center justify-center rounded-md hover:bg-subtle transition-colors cursor-pointer"
        title="Change color"
      >
        <span
          className={`size-10 rounded-full ${notionStyle ? "" : currentDef.dotColor}`}
          style={
            notionStyle ? { backgroundColor: notionStyle.color as string } : undefined
          }
        />
      </UiSdkPopoverTrigger>
      <UiSdkPopoverContent
        align="end"
        className="w-[240px] p-10 bg-popover"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-caption font-medium text-secondary mb-6">
          Notion colors
        </div>
        <div className="grid grid-cols-3 gap-4 mb-10">
          {NOTION_COLORS.map((nc) => (
            <button
              key={nc.name}
              type="button"
              onClick={() => onChangeColor(nc.name)}
              className={`h-22 rounded-md px-6 text-caption font-medium cursor-pointer transition-transform pastel-pill-${getTagBadgeVariant(nc.name)} ${
                color === nc.name ? "ring-1 ring-primary scale-105" : "hover:scale-105"
              }`}
            >
              {nc.label}
            </button>
          ))}
        </div>

        <div className="text-caption font-medium text-secondary mb-6">
          Full spectrum
        </div>
        <div className="grid grid-cols-6 gap-5 mb-10">
          {COLOR_PALETTE.filter((c) => c.id !== "gray").map((c) => (
            <button
              key={c.id}
              type="button"
              title={c.label}
              onClick={() => onChangeColor(c.id)}
              className={`size-18 rounded-full transition-transform cursor-pointer ${c.dotColor} ${
                color === c.id ? "ring-2 ring-primary scale-110" : "hover:scale-110"
              }`}
            />
          ))}
        </div>

        <div className="text-caption font-medium text-secondary mb-4">
          Custom hex
        </div>
        <div className="flex items-center gap-6">
          <input
            type="color"
            value={color?.startsWith("#") ? color : "#2383e2"}
            onChange={(e) => {
              setCustomHex(e.target.value);
              onChangeColor(e.target.value);
            }}
            className="size-24 rounded cursor-pointer border border-line bg-transparent"
          />
          <input
            type="text"
            placeholder="#2383e2"
            value={customHex}
            onChange={(e) => setCustomHex(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && customHex) onChangeColor(customHex);
            }}
            onBlur={() => {
              if (customHex && customHex !== color) onChangeColor(customHex);
            }}
            className="h-24 flex-1 rounded-md border border-line bg-canvas px-6 font-mono text-eyebrow text-primary"
          />
        </div>
      </UiSdkPopoverContent>
    </UiSdkPopover>
  );
}

function StatusDot({ group, color }: { group?: string; color?: string }) {
  if (group === "complete") {
    return (
      <span className="flex size-10 items-center justify-center rounded-full bg-emerald-500 text-white shrink-0">
        <Check className="size-7 stroke-[3]" />
      </span>
    );
  }
  if (group === "in_progress") {
    return (
      <span className="size-9 rounded-full border-2 border-dashed border-sky-500 animate-[spin_8s_linear_infinite] shrink-0" />
    );
  }
  const def = getColorDef(color);
  return <span className={`size-8 rounded-full shrink-0 ${def.dotColor}`} />;
}

export function NotionCellRenderer({
  column,
  value,
  readOnly = false,
  isDark: isDarkProp,
  sequences = [],
  onChange,
  onUpdateColumn,
}: NotionCellRendererProps) {
  const systemDark = useDarkMode();
  const isDark = isDarkProp ?? systemDark;
  const [isEditing, setIsEditing] = useState(false);
  const [tempText, setTempText] = useState(String(value ?? ""));
  const [jsonDialogOpen, setJsonDialogOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [newColor, setNewColor] = useState<BadgeColor>(() =>
    getNextPaletteColor(column.options?.length ?? 0),
  );
  const [seqBusy, setSeqBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const commitText = () => {
    setIsEditing(false);
    if (column.type === "number" || column.type === "progress" || column.type === "rating") {
      const num = Number(tempText);
      onChange?.(Number.isNaN(num) ? 0 : num);
    } else {
      onChange?.(tempText);
    }
  };

  const handleChangeOptionColor = (optId: string, color: string) => {
    if (!column.options || !onUpdateColumn) return;
    onUpdateColumn({
      ...column,
      options: column.options.map((o) => (o.id === optId ? { ...o, color } : o)),
    });
  };

  // 1. Checkbox
  if (column.type === "checkbox") {
    return (
      <div className="flex items-center justify-center">
        <Checkbox
          checked={Boolean(value)}
          disabled={readOnly}
          onCheckedChange={(checked) => onChange?.(Boolean(checked))}
          className="size-15 rounded-[3px] border-line-strong/40 data-[state=checked]:bg-[#2383e2] data-[state=checked]:border-[#2383e2] cursor-pointer"
        />
      </div>
    );
  }

  // 2. Sequence-linked Property
  if (column.type === "sequence") {
    const strVal = String(value ?? "");
    const seqName = column.config?.sequenceName || sequences[0]?.name;

    const handlePullNext = async (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!seqName || readOnly || seqBusy) return;
      setSeqBusy(true);
      try {
        const res = await sequencesApi.next(seqName);
        onChange?.(res.formatted);
        if (res.warning) toast.warning(res.formatted, res.warning);
      } catch (err) {
        toast.error(
          `Sequence "${seqName}" error`,
          err instanceof Error ? err.message : "Could not allocate next value",
        );
      } finally {
        setSeqBusy(false);
      }
    };

    if (isEditing && !readOnly) {
      return (
        <input
          ref={inputRef}
          type="text"
          value={tempText}
          onChange={(e) => setTempText(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitText();
            else if (e.key === "Escape") {
              setIsEditing(false);
              setTempText(strVal);
            }
          }}
          className="h-26 w-full rounded border border-[#2383e2] bg-canvas px-6 font-mono text-caption text-primary outline-none"
        />
      );
    }

    return (
      <div className="flex items-center justify-between gap-6 w-full group/seq">
        <div
          onClick={() => {
            if (!readOnly) {
              setTempText(strVal);
              setIsEditing(true);
            }
          }}
          className="min-w-0 flex-1 truncate cursor-text"
        >
          {strVal ? (
            <span className="inline-flex items-center gap-4 rounded-md border border-sky-500/25 bg-sky-500/10 px-6 py-2 font-mono text-[11px] font-semibold text-sky-700 dark:text-sky-300">
              <Hash className="size-10 opacity-75 shrink-0" />
              <span className="truncate">{strVal}</span>
            </span>
          ) : (
            <span className="text-[11px] text-secondary/45 italic">
              {seqName ? `Auto (${seqName})` : "Unassigned"}
            </span>
          )}
        </div>
        {!readOnly && seqName && (
          <button
            type="button"
            onClick={(e) => void handlePullNext(e)}
            disabled={seqBusy}
            title={`Generate next from ${seqName}`}
            className="opacity-0 group-hover/seq:opacity-100 focus:opacity-100 inline-flex h-20 items-center gap-3 rounded px-5 text-[11px] font-medium bg-sky-500/12 text-sky-600 dark:text-sky-300 hover:bg-sky-500/20 transition-[color,background-color,border-color,opacity,transform] cursor-pointer shrink-0"
          >
            <Sparkles className={`size-10 ${seqBusy ? "animate-spin" : ""}`} />
            <span>Next</span>
          </button>
        )}
      </div>
    );
  }

  // 3. Status or Single Select
  if (column.type === "select" || column.type === "status") {
    const stringVal = String(value ?? "");
    const options = column.options ?? [];
    const currentOpt = options.find((o) => o.label === stringVal);
    const colorDef = getColorDef(currentOpt?.color, stringVal);
    const notionStyle = getNotionPillStyles(currentOpt?.color, isDark);
    const trimmed = search.trim();
    const exactMatch = options.some((o) => o.label.toLowerCase() === trimmed.toLowerCase());
    const filtered = options.filter((o) => o.label.toLowerCase().includes(trimmed.toLowerCase()));

    const handleCreate = () => {
      if (!trimmed) return;
      const opt: SelectOption = {
        id: `opt_${Date.now()}`,
        label: trimmed,
        color: newColor,
        ...(column.type === "status" ? { group: "in_progress" } : {}),
      };
      onUpdateColumn?.({ ...column, options: [...options, opt] });
      onChange?.(trimmed);
      setSearch("");
      setNewColor(getNextPaletteColor(options.length + 1));
    };

    return (
      <UiSdkPopover>
        <UiSdkPopoverTrigger
          disabled={readOnly}
          className="flex w-full min-w-0 max-w-full items-center justify-start gap-4 rounded px-2 py-1 hover:bg-subtle/60 transition-colors cursor-pointer"
        >
          {stringVal ? (
            <Badge
              variant={getTagBadgeVariant(currentOpt?.color, stringVal)}
              size="md"
              style={notionStyle}
              title={stringVal}
              className="min-w-0 max-w-full justify-start"
            >
              {column.type === "status" ? (
                <StatusDot group={currentOpt?.group} color={currentOpt?.color} />
              ) : (
                <span
                  className="size-6 rounded-full shrink-0 bg-current opacity-75"
                />
              )}
              <span className="min-w-0 truncate">{stringVal}</span>
            </Badge>
          ) : (
            <span className="text-[11px] text-secondary/40 italic">Empty</span>
          )}
        </UiSdkPopoverTrigger>
        <UiSdkPopoverContent
          align="start"
          className="w-[260px] p-8 bg-popover"
          onClick={(e) => e.stopPropagation()}
        >
          {!readOnly && (
            <div className="mb-8 flex flex-col gap-6">
              <input
                type="text"
                placeholder="Search or create an option..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && trimmed && !exactMatch) {
                    e.preventDefault();
                    handleCreate();
                  }
                }}
                className="h-28 w-full rounded-md border border-line bg-subtle/40 px-8 text-caption text-primary outline-none focus:border-line-focus"
              />
              <ColorSwatchBar selectedColor={newColor} onSelectColor={setNewColor} />
              {trimmed && !exactMatch && (
                <button
                  type="button"
                  onClick={handleCreate}
                  className="flex items-center justify-between rounded-md bg-subtle px-8 py-5 text-caption font-medium text-primary hover:bg-subtle/80 cursor-pointer"
                >
                  <span className="flex items-center gap-6 truncate">
                    <span className={`size-8 rounded-full ${getColorDef(newColor).dotColor}`} />
                    <span className="truncate">Create &ldquo;{trimmed}&rdquo;</span>
                  </span>
                  <span className="text-eyebrow text-secondary">Enter</span>
                </button>
              )}
            </div>
          )}

          <div className="max-h-[210px] overflow-y-auto flex flex-col gap-2">
            {filtered.map((opt) => {
              const optStyle = getNotionPillStyles(opt.color, isDark);
              const optDef = getColorDef(opt.color, opt.label);
              return (
                <div
                  key={opt.id}
                  onClick={() => onChange?.(opt.label)}
                  className="flex items-center justify-between rounded-md px-6 py-4 hover:bg-subtle/70 cursor-pointer"
                >
                  <Badge
                    variant={getTagBadgeVariant(opt.color, opt.label)}
                    size="sm"
                    style={optStyle}
                    className="max-w-[180px] justify-start"
                  >
                    {column.type === "status" ? (
                      <StatusDot group={opt.group} color={opt.color} />
                    ) : (
                      <span className="size-6 rounded-full shrink-0 bg-current opacity-75" />
                    )}
                    <span className="truncate">{opt.label}</span>
                  </Badge>
                  <div className="flex items-center gap-4 shrink-0">
                    {!readOnly && (
                      <OptionColorMenu
                        color={opt.color}
                        isDark={isDark}
                        onChangeColor={(c) => handleChangeOptionColor(opt.id, c)}
                      />
                    )}
                    {stringVal === opt.label && <Check className="size-12 text-primary" />}
                  </div>
                </div>
              );
            })}
            {filtered.length === 0 && !trimmed && (
              <p className="py-8 text-center text-eyebrow text-secondary">No options yet</p>
            )}
          </div>

          {stringVal && !readOnly && (
            <div className="mt-6 pt-6 border-t border-line/60">
              <button
                type="button"
                onClick={() => onChange?.("")}
                className="w-full rounded-md px-6 py-4 text-left text-caption text-secondary hover:bg-subtle hover:text-destructive cursor-pointer"
              >
                Clear value
              </button>
            </div>
          )}
        </UiSdkPopoverContent>
      </UiSdkPopover>
    );
  }

  // 4. Multi-Select Tags
  if (column.type === "multiSelect") {
    const tags = Array.isArray(value) ? (value as string[]) : [];
    const options = column.options ?? [];
    const trimmed = search.trim();
    const exactMatch = options.some((o) => o.label.toLowerCase() === trimmed.toLowerCase());
    const filtered = options.filter((o) => o.label.toLowerCase().includes(trimmed.toLowerCase()));

    const toggleTag = (label: string) => {
      if (tags.includes(label)) {
        onChange?.(tags.filter((t) => t !== label));
      } else {
        onChange?.([...tags, label]);
      }
    };

    const handleCreateTag = () => {
      if (!trimmed) return;
      const opt: SelectOption = {
        id: `opt_${Date.now()}`,
        label: trimmed,
        color: newColor,
      };
      onUpdateColumn?.({ ...column, options: [...options, opt] });
      if (!tags.includes(trimmed)) onChange?.([...tags, trimmed]);
      setSearch("");
      setNewColor(getNextPaletteColor(options.length + 1));
    };

    return (
      <div className="flex w-full min-w-0 flex-wrap items-center gap-4">
        {tags.map((t) => {
          const opt = options.find((o) => o.label === t);
          const colorDef = getColorDef(opt?.color, t);
          const notionStyle = getNotionPillStyles(opt?.color, isDark);
          return (
            <Badge
              key={t}
              variant={getTagBadgeVariant(opt?.color, t)}
              size="md"
              style={notionStyle}
              title={t}
              className="min-w-0 max-w-full justify-start"
            >
              <span className="size-6 rounded-full shrink-0 bg-current opacity-75" />
              <span className="min-w-0 truncate">{t}</span>
              {!readOnly && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange?.(tags.filter((item) => item !== t));
                  }}
                  className="shrink-0 rounded p-[1px] opacity-70 hover:opacity-100 hover:bg-black/10 dark:hover:bg-white/15 cursor-pointer"
                >
                  <X className="size-10" />
                </button>
              )}
            </Badge>
          );
        })}

        {!readOnly && (
          <UiSdkPopover>
            <UiSdkPopoverTrigger className="inline-flex items-center gap-2 rounded-md px-5 py-1.5 text-[11px] text-secondary/70 hover:bg-subtle hover:text-primary transition-colors cursor-pointer">
              <Plus className="size-11" />
              {tags.length === 0 && <span>Add tag</span>}
            </UiSdkPopoverTrigger>
            <UiSdkPopoverContent
              align="start"
              className="w-[270px] p-8 bg-popover"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-8 flex flex-col gap-6">
                <input
                  type="text"
                  placeholder="Search or create tag..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && trimmed && !exactMatch) {
                      e.preventDefault();
                      handleCreateTag();
                    }
                  }}
                  className="h-28 w-full rounded-md border border-line bg-subtle/40 px-8 text-caption text-primary outline-none focus:border-line-focus"
                />
                <ColorSwatchBar selectedColor={newColor} onSelectColor={setNewColor} />
                {trimmed && !exactMatch && (
                  <button
                    type="button"
                    onClick={handleCreateTag}
                    className="flex items-center justify-between rounded-md bg-subtle px-8 py-5 text-caption font-medium text-primary hover:bg-subtle/80 cursor-pointer"
                  >
                    <span className="flex items-center gap-6 truncate">
                      <span className={`size-8 rounded-full ${getColorDef(newColor).dotColor}`} />
                      <span className="truncate">Create &ldquo;{trimmed}&rdquo;</span>
                    </span>
                    <span className="text-eyebrow text-secondary">Enter</span>
                  </button>
                )}
              </div>

              <div className="max-h-[210px] overflow-y-auto flex flex-col gap-2">
                {filtered.map((opt) => {
                  const selected = tags.includes(opt.label);
                  const optStyle = getNotionPillStyles(opt.color, isDark);
                  const optDef = getColorDef(opt.color, opt.label);
                  return (
                    <div
                      key={opt.id}
                      onClick={() => toggleTag(opt.label)}
                      className="flex items-center justify-between rounded-md px-6 py-4 hover:bg-subtle/70 cursor-pointer"
                    >
                      <Badge
                        variant={getTagBadgeVariant(opt.color, opt.label)}
                        size="sm"
                        style={optStyle}
                        className="max-w-[180px] justify-start"
                      >
                        <span className="size-6 rounded-full shrink-0 bg-current opacity-75" />
                        <span className="truncate">{opt.label}</span>
                      </Badge>
                      <div className="flex items-center gap-4 shrink-0">
                        <OptionColorMenu
                          color={opt.color}
                          isDark={isDark}
                          onChangeColor={(c) => handleChangeOptionColor(opt.id, c)}
                        />
                        {selected && <Check className="size-12 text-primary" />}
                      </div>
                    </div>
                  );
                })}
              </div>
            </UiSdkPopoverContent>
          </UiSdkPopover>
        )}
      </div>
    );
  }

  // 5. Rating (1-5 Stars)
  if (column.type === "rating") {
    const maxStars = column.config?.ratingMax ?? 5;
    const score = Math.max(0, Math.min(maxStars, Number(value) || 0));
    return (
      <div className="flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
        {Array.from({ length: maxStars }, (_, i) => {
          const val = i + 1;
          const active = val <= score;
          return (
            <button
              key={val}
              type="button"
              disabled={readOnly}
              onClick={() => onChange?.(score === val ? 0 : val)}
              className="p-1 transition-transform hover:scale-115 cursor-pointer disabled:cursor-default"
              title={`${val} / ${maxStars}`}
            >
              <Star
                className={`size-13 ${
                  active
                    ? "fill-amber-400 text-amber-500"
                    : "text-secondary/35 hover:text-amber-400/70"
                }`}
              />
            </button>
          );
        })}
      </div>
    );
  }

  // 6. Progress Bar
  if (column.type === "progress") {
    const pct = Math.max(0, Math.min(100, Number(value) || 0));
    const colorDef = getColorDef(column.config?.progressColor || "emerald");
    return (
      <UiSdkPopover>
        <UiSdkPopoverTrigger
          disabled={readOnly}
          className="flex w-full items-center gap-8 rounded px-2 py-2 hover:bg-subtle/50 cursor-pointer"
        >
          <div className="h-6 flex-1 overflow-hidden rounded-full bg-subtle">
            <div
              className={`h-full rounded-full transition-[color,background-color,border-color,opacity,transform] duration-300 ${colorDef.dotColor}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="w-34 text-right font-mono text-[11px] font-medium text-secondary">
            {pct}%
          </span>
        </UiSdkPopoverTrigger>
        <UiSdkPopoverContent
          align="start"
          className="w-[220px] p-10 bg-popover"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between mb-6 text-caption">
            <span className="font-medium text-primary">Progress</span>
            <span className="font-mono font-semibold text-primary">{pct}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={pct}
            onChange={(e) => onChange?.(Number(e.target.value))}
            className="w-full accent-[#2383e2] cursor-pointer"
          />
          <div className="mt-8 flex justify-between gap-4">
            {[0, 25, 50, 75, 100].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => onChange?.(v)}
                className="flex-1 rounded bg-subtle py-3 text-[11px] font-mono text-secondary hover:text-primary cursor-pointer"
              >
                {v}%
              </button>
            ))}
          </div>
        </UiSdkPopoverContent>
      </UiSdkPopover>
    );
  }

  // 7. Person
  if (column.type === "person") {
    const personName = String(value ?? "");
    if (isEditing && !readOnly) {
      return (
        <input
          ref={inputRef}
          type="text"
          value={tempText}
          onChange={(e) => setTempText(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitText();
            else if (e.key === "Escape") {
              setIsEditing(false);
              setTempText(personName);
            }
          }}
          className="h-26 w-full rounded border border-[#2383e2] bg-canvas px-6 text-caption text-primary outline-none"
        />
      );
    }

    const def = getColorDef(undefined, personName || "User");
    const initials = personName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? "")
      .join("");

    return (
      <div
        onClick={() => {
          if (!readOnly) {
            setTempText(personName);
            setIsEditing(true);
          }
        }}
        className="flex items-center gap-6 cursor-text truncate"
      >
        {personName ? (
          <>
            <span
              className={`flex size-18 items-center justify-center rounded-full text-[11px] font-bold text-white shrink-0 ${def.dotColor}`}
            >
              {initials || <User className="size-10" />}
            </span>
            <span className="truncate text-caption text-primary">{personName}</span>
          </>
        ) : (
          <span className="text-[11px] text-secondary/40 italic">Assign...</span>
        )}
      </div>
    );
  }

  // 8. URL & Email
  if (column.type === "url" || column.type === "email") {
    const str = String(value ?? "");
    if (isEditing && !readOnly) {
      return (
        <input
          ref={inputRef}
          type="text"
          value={tempText}
          onChange={(e) => setTempText(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitText();
            else if (e.key === "Escape") {
              setIsEditing(false);
              setTempText(str);
            }
          }}
          className="h-26 w-full rounded border border-[#2383e2] bg-canvas px-6 font-mono text-caption text-primary outline-none"
        />
      );
    }
    if (!str) {
      return (
        <div
          onClick={() => {
            if (!readOnly) {
              setTempText("");
              setIsEditing(true);
            }
          }}
          className="min-h-22 flex items-center text-[11px] text-secondary/40 italic cursor-text"
        >
          Empty
        </div>
      );
    }
    return (
      <div
        onClick={() => {
          if (!readOnly) {
            setTempText(str);
            setIsEditing(true);
          }
        }}
        className="flex items-center gap-4 truncate group/link cursor-text"
      >
        <a
          href={column.type === "email" ? `mailto:${str}` : str}
          target={column.type === "url" ? "_blank" : undefined}
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="truncate text-caption text-[#2383e2] hover:underline"
        >
          {str}
        </a>
        {column.type === "email" ? (
          <Mail className="size-11 text-secondary opacity-60 shrink-0" />
        ) : (
          <ExternalLink className="size-11 text-secondary opacity-60 shrink-0" />
        )}
      </div>
    );
  }

  // 9. JSON
  if (column.type === "json") {
    const hasData = value !== null && value !== undefined && Object.keys(value).length > 0;
    return (
      <div className="flex items-center">
        <Button
          variant="outline"
          size="xs"
          onClick={(e) => {
            e.stopPropagation();
            setJsonDialogOpen(true);
          }}
          className="h-22 px-8 font-mono text-[11px]"
        >
          {hasData ? "{ } Inspect" : "{ } Empty"}
        </Button>
        {jsonDialogOpen && (
          <JsonViewerDialog
            open={jsonDialogOpen}
            onOpenChange={setJsonDialogOpen}
            data={typeof value === "object" && value !== null ? value : null}
            title={`${column.name} payload`}
            readOnly={readOnly}
            onSave={(updated) => onChange?.(updated as TableCellData)}
          />
        )}
      </div>
    );
  }

  // 10. Date
  if (column.type === "date") {
    return (
      <NotionDatePicker
        value={value ? String(value) : ""}
        onChange={(newDate) => onChange?.(newDate)}
        readOnly={readOnly}
      />
    );
  }

  // 11. Text & Number inline editing
  if (isEditing && !readOnly) {
    return (
      <input
        ref={inputRef}
        type={column.type === "number" ? "number" : "text"}
        value={tempText}
        onChange={(e) => setTempText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === "Enter") commitText();
          else if (e.key === "Escape") {
            setIsEditing(false);
            setTempText(String(value ?? ""));
          }
        }}
        className="h-26 w-full rounded border border-[#2383e2] bg-canvas px-6 text-caption text-primary outline-none"
      />
    );
  }

  const displayText = value === null || value === undefined ? "" : String(value);
  const formattedNumber =
    column.type === "number" && displayText && column.config?.numberFormat === "currency"
      ? `$${Number(displayText).toLocaleString()}`
      : column.type === "number" && displayText && column.config?.numberFormat === "percent"
        ? `${displayText}%`
        : displayText;

  return (
    <div
      onClick={() => {
        if (!readOnly) {
          setTempText(displayText);
          setIsEditing(true);
        }
      }}
      className={`min-h-22 flex items-center truncate rounded px-4 -mx-4 transition-colors ${
        readOnly ? "" : "cursor-text hover:bg-subtle/50"
      }`}
      title={displayText}
    >
      {formattedNumber ? (
        <span className={column.type === "number" ? "font-mono text-primary" : "text-primary"}>
          {formattedNumber}
        </span>
      ) : (
        <span className="text-[11px] text-secondary/35 italic">—</span>
      )}
    </div>
  );
}

export default NotionCellRenderer;
