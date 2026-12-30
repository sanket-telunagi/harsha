import {
  Check as IconCheck,
  ChevronDown as IconChevronDown,
  ExternalLink as IconExternalLink,
  Palette as IconPalette,
  Plus as IconPlus,
  X as IconX,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { BadgeColor, SelectOption, TableCellData, TableColumn } from "../types";
import {
  COLOR_PALETTE,
  getColorDef,
  getNextPaletteColor,
  getNotionPillStyles,
  getTagColorClass,
  NOTION_COLORS,
} from "./color-utils";
import { JsonViewerDialog } from "./json-viewer-dialog";
import { NotionDatePicker } from "./notion-date-picker";

export interface CellRendererProps {
  column: TableColumn;
  rowId: string;
  value: TableCellData;
  readOnly?: boolean;
  onChange?: (val: TableCellData) => void;
  onUpdateColumn?: (column: TableColumn) => void;
}

/**
 * Quick inline color palette swatches for selecting or changing colors.
 */
function ColorSwatches({
  selectedColor,
  onSelectColor,
}: {
  selectedColor?: string;
  onSelectColor: (color: BadgeColor) => void;
}) {
  const primaryColors = COLOR_PALETTE.filter((c) => c.id !== "gray" && c.id !== "slate").slice(
    0,
    10,
  );

  return (
    <div
      className="flex items-center gap-3 py-2 px-1 overflow-x-auto scrollbar-none"
      onClick={(e) => e.stopPropagation()}
    >
      {primaryColors.map((c) => {
        const isSelected = selectedColor === c.id;
        return (
          <button
            key={c.id}
            type="button"
            title={c.label}
            onClick={() => onSelectColor(c.id)}
            className={`size-14 rounded-full transition-transform cursor-pointer shrink-0 ${c.dotColor} ${
              isSelected
                ? "ring-2 ring-primary scale-110"
                : "hover:scale-105 opacity-80 hover:opacity-100"
            }`}
          />
        );
      })}
    </div>
  );
}

/**
 * Dropdown button to re-color an existing tag/option. Supports Notion palette & custom hex.
 */
function OptionColorPicker({
  color,
  onChangeColor,
}: {
  color?: string;
  onChangeColor: (newColor: string) => void;
}) {
  const [customHex, setCustomHex] = useState(color?.startsWith("#") ? color : "");
  const notionStyle = getNotionPillStyles(color);
  const currentDef = getColorDef(color);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        onClick={(e) => e.stopPropagation()}
        className="flex size-16 items-center justify-center rounded-full hover:bg-subtle transition-colors cursor-pointer outline-none"
        title="Change tag color"
      >
        <span
          className={`size-8 rounded-full ${notionStyle ? "" : currentDef.dotColor}`}
          style={
            notionStyle ? { backgroundColor: notionStyle.backgroundColor as string } : undefined
          }
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="p-4 w-220 shadow-md">
        <div className="text-eyebrow font-medium text-secondary px-2 mb-2">Notion Colors</div>
        <div className="grid grid-cols-3 gap-2 px-1 mb-4">
          {NOTION_COLORS.map((nc) => (
            <button
              key={nc.name}
              type="button"
              title={nc.label}
              onClick={(e) => {
                e.stopPropagation();
                onChangeColor(nc.name);
              }}
              style={{ backgroundColor: nc.lightBg, color: nc.lightFg }}
              className={`h-20 rounded px-4 text-eyebrow font-medium transition-[color,background-color,border-color,opacity,transform] cursor-pointer border ${
                color === nc.name
                  ? "ring-1 ring-primary scale-105"
                  : "hover:scale-105 opacity-90 hover:opacity-100"
              }`}
            >
              {nc.label}
            </button>
          ))}
        </div>

        <div className="text-eyebrow font-medium text-secondary px-2 mb-2">Palette Colors</div>
        <div className="grid grid-cols-5 gap-3 p-2 mb-3">
          {COLOR_PALETTE.filter((c) => c.id !== "gray")
            .slice(0, 10)
            .map((c) => (
              <button
                key={c.id}
                type="button"
                title={c.label}
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeColor(c.id);
                }}
                className={`size-16 rounded-full transition-[color,background-color,border-color,opacity,transform] cursor-pointer ${c.dotColor} ${
                  color === c.id
                    ? "ring-2 ring-primary scale-110"
                    : "hover:scale-110 opacity-80 hover:opacity-100"
                }`}
              />
            ))}
        </div>

        <div className="text-eyebrow font-medium text-secondary px-2 mb-1">Custom Hex</div>
        <div className="flex items-center gap-3 px-1">
          <input
            type="color"
            value={color?.startsWith("#") ? color : "#0088ff"}
            onChange={(e) => {
              e.stopPropagation();
              setCustomHex(e.target.value);
              onChangeColor(e.target.value);
            }}
            className="size-22 rounded cursor-pointer border border-line bg-transparent p-0"
            title="Pick native color"
          />
          <input
            type="text"
            placeholder="#0088ff"
            value={customHex}
            onChange={(e) => setCustomHex(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && customHex) {
                e.stopPropagation();
                onChangeColor(customHex);
              }
            }}
            onBlur={() => {
              if (customHex && customHex !== color) {
                onChangeColor(customHex);
              }
            }}
            className="h-24 flex-1 rounded-control border border-line bg-subtle/50 px-6 font-mono text-eyebrow text-primary"
          />
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function CellRenderer({
  column,
  rowId,
  value,
  readOnly = false,
  onChange,
  onUpdateColumn,
}: CellRendererProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [tempText, setTempText] = useState(String(value ?? ""));
  const [jsonDialogOpen, setJsonDialogOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // States for interactive Tag and Select search & create
  const [tagSearch, setTagSearch] = useState("");
  const [tagNewColor, setTagNewColor] = useState<BadgeColor>(() =>
    getNextPaletteColor(column.options?.length ?? 0),
  );

  const [selectSearch, setSelectSearch] = useState("");
  const [selectNewColor, setSelectNewColor] = useState<BadgeColor>(() =>
    getNextPaletteColor(column.options?.length ?? 0),
  );

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const commitText = () => {
    setIsEditing(false);
    if (column.type === "number") {
      const num = Number(tempText);
      onChange?.(isNaN(num) ? 0 : num);
    } else {
      onChange?.(tempText);
    }
  };

  // Helper to change color of any existing option on the column
  const handleChangeOptionColor = (optId: string, newColor: BadgeColor | string) => {
    if (!column.options || !onUpdateColumn) return;
    const updated = column.options.map((o) => (o.id === optId ? { ...o, color: newColor } : o));
    onUpdateColumn({ ...column, options: updated });
  };

  // 1. Checkbox
  if (column.type === "checkbox") {
    const isChecked = Boolean(value);
    return (
      <div className="flex items-center justify-center">
        <Checkbox
          checked={isChecked}
          disabled={readOnly}
          onCheckedChange={(checked) => onChange?.(Boolean(checked))}
          className="size-14 rounded-xs border-line hover:border-line-focus cursor-pointer"
        />
      </div>
    );
  }

  // 2. Select (Single Option with colors + on-the-go creation)
  if (column.type === "select") {
    const stringVal = String(value ?? "");
    const currentOpt = column.options?.find((o) => o.label === stringVal);
    const colorDef = getColorDef(currentOpt?.color, stringVal);

    const isEmployment =
      column.id.includes("employment") || stringVal === "Active" || stringVal === "Inactive";
    const isActive = stringVal.toLowerCase() === "active";
    const isInactive = stringVal.toLowerCase() === "inactive";

    // Employment pill style with checkmark or X
    if (isEmployment && stringVal) {
      return (
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={readOnly}
            className={`inline-flex items-center gap-4 rounded-full px-8 py-1 text-eyebrow font-semibold border transition-[color,background-color,border-color,opacity,transform] cursor-pointer outline-none hover:opacity-85 ${
              isActive
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                : isInactive
                  ? "bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30"
                  : "bg-subtle text-secondary border-line"
            }`}
          >
            {isActive && (
              <IconCheck className="size-11 stroke-[2.5] text-emerald-600 dark:text-emerald-400" />
            )}
            {isInactive && (
              <IconX className="size-11 stroke-[2.5] text-rose-600 dark:text-rose-400" />
            )}
            <span>{stringVal}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-140 p-4 shadow-md">
            {column.options?.map((opt) => (
              <DropdownMenuItem
                key={opt.id}
                onClick={() => onChange?.(opt.label)}
                className="flex items-center justify-between text-caption py-3 cursor-pointer font-medium"
              >
                <span className="flex items-center gap-4">
                  {opt.label === "Active" && <IconCheck className="size-12 text-emerald-600" />}
                  {opt.label === "Inactive" && <IconX className="size-12 text-rose-600" />}
                  {opt.label}
                </span>
                {stringVal === opt.label && <IconCheck className="size-12 text-primary" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      );
    }

    // Filter available options by search query
    const filteredSelectOptions = (column.options || []).filter((o) =>
      o.label.toLowerCase().includes(selectSearch.trim().toLowerCase()),
    );
    const trimmedSelectSearch = selectSearch.trim();
    const exactSelectMatch = (column.options || []).some(
      (o) => o.label.toLowerCase() === trimmedSelectSearch.toLowerCase(),
    );

    const handleCreateSelectOption = () => {
      if (!trimmedSelectSearch) return;
      const newOpt: SelectOption = {
        id: `opt_${Date.now()}`,
        label: trimmedSelectSearch,
        color: selectNewColor,
      };
      if (onUpdateColumn) {
        onUpdateColumn({ ...column, options: [...(column.options || []), newOpt] });
      }
      onChange?.(trimmedSelectSearch);
      setSelectSearch("");
    };

    const notionStyle = getNotionPillStyles(currentOpt?.color);

    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={readOnly}
          className="inline-flex items-center gap-6 rounded-control px-6 py-1 text-caption font-medium text-primary hover:bg-subtle transition-colors outline-none cursor-pointer group max-w-full"
        >
          {stringVal ? (
            <span
              style={notionStyle}
              className={`inline-flex items-center gap-4 rounded-full border px-8 py-1 text-eyebrow font-medium ${notionStyle ? "" : colorDef.pillClasses}`}
            >
              <span
                className={`size-6 rounded-full ${notionStyle ? "" : colorDef.dotColor}`}
                style={notionStyle ? { backgroundColor: notionStyle.color as string } : undefined}
              />
              <span className="truncate">{stringVal}</span>
            </span>
          ) : (
            <span className="text-secondary/40 italic">—</span>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-240 p-6 shadow-xl">
          {/* Search or Create input */}
          {!readOnly && (
            <div className="mb-6 flex flex-col gap-4">
              <input
                type="text"
                placeholder="Search or create option..."
                value={selectSearch}
                onChange={(e) => setSelectSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (!exactSelectMatch && trimmedSelectSearch) {
                      handleCreateSelectOption();
                    }
                  }
                }}
                className="h-28 w-full rounded-control border border-line bg-subtle/50 px-8 text-caption text-primary placeholder:text-secondary/50 outline-none focus:border-line-focus"
                autoFocus
              />

              {/* Color swatches for new option */}
              <div className="flex items-center justify-between">
                <span className="text-eyebrow text-secondary">Color:</span>
                <ColorSwatches
                  selectedColor={selectNewColor}
                  onSelectColor={(col) => setSelectNewColor(col)}
                />
              </div>

              {/* Create new option button */}
              {trimmedSelectSearch && !exactSelectMatch && (
                <button
                  type="button"
                  onClick={handleCreateSelectOption}
                  className="flex items-center justify-between rounded-control bg-subtle px-8 py-4 text-caption font-medium text-primary hover:bg-subtle/80 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-6 truncate">
                    <span
                      className={`size-8 rounded-full ${getColorDef(selectNewColor).dotColor}`}
                    />
                    <span className="truncate">Create &ldquo;{trimmedSelectSearch}&rdquo;</span>
                  </span>
                  <span className="text-eyebrow text-secondary shrink-0">↵ Enter</span>
                </button>
              )}
            </div>
          )}

          {/* List of existing options */}
          <div className="max-h-180 overflow-y-auto flex flex-col gap-2">
            {filteredSelectOptions.map((opt) => {
              const optColor = getColorDef(opt.color, opt.label);
              return (
                <div
                  key={opt.id}
                  onClick={() => onChange?.(opt.label)}
                  className="flex items-center justify-between rounded-control px-6 py-3 hover:bg-subtle/70 transition-colors cursor-pointer group"
                >
                  <span className="flex items-center gap-6 font-medium text-primary truncate">
                    <span className={`size-8 rounded-full shrink-0 ${optColor.dotColor}`} />
                    <span className="truncate">{opt.label}</span>
                  </span>
                  <div className="flex items-center gap-4 shrink-0">
                    {!readOnly && (
                      <OptionColorPicker
                        color={opt.color}
                        onChangeColor={(newCol) => handleChangeOptionColor(opt.id, newCol)}
                      />
                    )}
                    {stringVal === opt.label && <IconCheck className="size-12 text-primary" />}
                  </div>
                </div>
              );
            })}
            {filteredSelectOptions.length === 0 && !trimmedSelectSearch && (
              <p className="py-6 text-center text-eyebrow text-secondary">
                No options yet. Type above to create one.
              </p>
            )}
          </div>

          {stringVal && (
            <div className="mt-4 pt-4 border-t border-line">
              <button
                type="button"
                onClick={() => onChange?.("")}
                className="w-full text-left text-caption text-secondary hover:text-line-error px-6 py-2 rounded-control hover:bg-subtle transition-colors cursor-pointer"
              >
                Clear selection
              </button>
            </div>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  // 3. Multi-Select (Custom Tags on the go + Color support)
  if (column.type === "multiSelect") {
    const tags = Array.isArray(value) ? (value as string[]) : [];

    const removeTag = (tagToRemove: string) => {
      onChange?.(tags.filter((t) => t !== tagToRemove));
    };

    const toggleTag = (tagToToggle: string) => {
      if (tags.includes(tagToToggle)) {
        removeTag(tagToToggle);
      } else {
        onChange?.([...tags, tagToToggle]);
      }
    };

    const trimmedTagSearch = tagSearch.trim();
    const exactTagMatch = (column.options || []).some(
      (o) => o.label.toLowerCase() === trimmedTagSearch.toLowerCase(),
    );
    const filteredTagOptions = (column.options || []).filter((o) =>
      o.label.toLowerCase().includes(trimmedTagSearch.toLowerCase()),
    );

    const handleCreateTag = () => {
      if (!trimmedTagSearch) return;
      const newOpt: SelectOption = {
        id: `opt_${Date.now()}`,
        label: trimmedTagSearch,
        color: tagNewColor,
      };

      if (onUpdateColumn) {
        onUpdateColumn({
          ...column,
          options: [...(column.options || []), newOpt],
        });
      }

      if (!tags.includes(trimmedTagSearch)) {
        onChange?.([...tags, trimmedTagSearch]);
      }
      setTagSearch("");
      setTagNewColor(getNextPaletteColor((column.options?.length ?? 0) + 1));
    };

    return (
      <div className="flex flex-wrap items-center gap-4">
        {/* Render active tag pills */}
        {tags.map((t) => {
          const opt = column.options?.find((o) => o.label === t);
          const colorDef = getColorDef(opt?.color, t);
          const notionStyle = getNotionPillStyles(opt?.color);
          return (
            <span
              key={t}
              style={notionStyle}
              className={`inline-flex items-center gap-4 rounded-full border px-8 py-1 text-eyebrow font-medium transition-[color,background-color,border-color,opacity,transform] ${notionStyle ? "" : colorDef.pillClasses}`}
            >
              <span
                className={`size-6 rounded-full ${notionStyle ? "" : colorDef.dotColor}`}
                style={notionStyle ? { backgroundColor: notionStyle.color as string } : undefined}
              />
              <span>{t}</span>
              {!readOnly && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeTag(t);
                  }}
                  className="rounded-full p-1 hover:bg-black/10 dark:hover:bg-white/20 transition-colors cursor-pointer"
                  title={`Remove ${t}`}
                >
                  <IconX className="size-10" />
                </button>
              )}
            </span>
          );
        })}

        {/* Add Tag Dropdown / Creator on the go */}
        {!readOnly && (
          <DropdownMenu>
            <DropdownMenuTrigger
              className="inline-flex items-center gap-2 rounded-full border border-dashed border-line hover:border-line-focus px-6 py-1 text-eyebrow text-secondary hover:text-primary transition-colors cursor-pointer outline-none"
              title="Add or create tag"
            >
              <IconPlus className="size-10" />
              <span>Tag</span>
            </DropdownMenuTrigger>

            <DropdownMenuContent align="start" className="w-260 p-6 shadow-xl">
              {/* Search or Create input */}
              <div className="mb-6 flex flex-col gap-4">
                <input
                  type="text"
                  placeholder="Search or create tag..."
                  value={tagSearch}
                  onChange={(e) => setTagSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (!exactTagMatch && trimmedTagSearch) {
                        handleCreateTag();
                      }
                    }
                  }}
                  className="h-28 w-full rounded-control border border-line bg-subtle/50 px-8 text-caption text-primary placeholder:text-secondary/50 outline-none focus:border-line-focus"
                  autoFocus
                />

                {/* Color swatches for new tag */}
                <div className="flex items-center justify-between">
                  <span className="text-eyebrow text-secondary">Color:</span>
                  <ColorSwatches
                    selectedColor={tagNewColor}
                    onSelectColor={(col) => setTagNewColor(col)}
                  />
                </div>

                {/* Create button if user typed custom tag */}
                {trimmedTagSearch && !exactTagMatch && (
                  <button
                    type="button"
                    onClick={handleCreateTag}
                    className="flex items-center justify-between rounded-control bg-subtle px-8 py-4 text-caption font-medium text-primary hover:bg-subtle/80 transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-6 truncate">
                      <span
                        className={`size-8 rounded-full ${getColorDef(tagNewColor).dotColor}`}
                      />
                      <span className="truncate">Create &ldquo;{trimmedTagSearch}&rdquo;</span>
                    </span>
                    <span className="text-eyebrow text-secondary shrink-0">↵ Enter</span>
                  </button>
                )}
              </div>

              {/* List of existing tags */}
              <div className="max-h-200 overflow-y-auto flex flex-col gap-2">
                {filteredTagOptions.map((opt) => {
                  const isSelected = tags.includes(opt.label);
                  const optColor = getColorDef(opt.color, opt.label);
                  return (
                    <div
                      key={opt.id}
                      onClick={() => toggleTag(opt.label)}
                      className="flex items-center justify-between rounded-control px-6 py-3 hover:bg-subtle/70 transition-colors cursor-pointer group"
                    >
                      <span className="flex items-center gap-6 text-caption font-medium text-primary truncate">
                        <span className={`size-8 rounded-full shrink-0 ${optColor.dotColor}`} />
                        <span className="truncate">{opt.label}</span>
                      </span>
                      <div className="flex items-center gap-4 shrink-0">
                        <OptionColorPicker
                          color={opt.color}
                          onChangeColor={(newCol) => handleChangeOptionColor(opt.id, newCol)}
                        />
                        {isSelected && <IconCheck className="size-12 text-primary" />}
                      </div>
                    </div>
                  );
                })}

                {filteredTagOptions.length === 0 && !trimmedTagSearch && (
                  <p className="py-8 text-center text-eyebrow text-secondary">
                    No tags yet. Type above to create one.
                  </p>
                )}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    );
  }

  // 4. URL
  if (column.type === "url") {
    const urlStr = String(value ?? "");
    if (!urlStr) return <span className="text-caption text-secondary/40 italic">—</span>;

    return (
      <div className="flex items-center gap-4 truncate group">
        <a
          href={urlStr}
          target="_blank"
          rel="noopener noreferrer"
          className="text-caption font-mono text-secondary hover:text-primary hover:underline truncate max-w-260"
          title={urlStr}
        >
          {urlStr}
        </a>
        <IconExternalLink className="size-12 shrink-0 text-secondary opacity-60 group-hover:opacity-100 transition-opacity" />
      </div>
    );
  }

  // 5. JSON Inspector
  if (column.type === "json") {
    const hasData = value !== null && value !== undefined && Object.keys(value).length > 0;
    return (
      <div className="flex items-center gap-6">
        <Button
          variant="outline"
          size="xs"
          onClick={() => setJsonDialogOpen(true)}
          className="h-22 px-6 text-eyebrow font-mono"
        >
          {hasData ? "View JSON" : "{ } Empty"}
        </Button>
        <JsonViewerDialog
          open={jsonDialogOpen}
          onOpenChange={setJsonDialogOpen}
          data={typeof value === "object" && value !== null ? value : null}
          title={`${column.name} payload`}
        />
      </div>
    );
  }

  // 6. Notion Date Picker
  if (column.type === "date") {
    return (
      <NotionDatePicker
        value={value ? String(value) : ""}
        onChange={(newDate) => onChange?.(newDate)}
        readOnly={readOnly}
      />
    );
  }

  // 7. Text & Number inline editing
  if (isEditing && !readOnly) {
    return (
      <input
        ref={inputRef}
        type={column.type === "number" ? "number" : "text"}
        value={tempText}
        onChange={(e) => setTempText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commitText();
          } else if (e.key === "Escape") {
            setIsEditing(false);
            setTempText(String(value ?? ""));
          }
        }}
        className="h-26 w-full rounded-control border border-line-focus bg-canvas px-6 text-caption text-primary outline-none ring-1 ring-line-focus"
      />
    );
  }

  const displayText = value === null || value === undefined ? "" : String(value);

  return (
    <div
      onClick={() => {
        if (!readOnly) {
          setTempText(displayText);
          setIsEditing(true);
        }
      }}
      className={`min-h-24 py-2 truncate transition-colors ${
        readOnly ? "" : "cursor-text hover:bg-subtle/50 px-4 -mx-4 rounded-control"
      }`}
      title={displayText}
    >
      {displayText ? (
        <span className={column.type === "number" ? "font-mono" : ""}>{displayText}</span>
      ) : (
        <span className="text-secondary/40 italic">—</span>
      )}
    </div>
  );
}

export default CellRenderer;
