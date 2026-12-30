import {
  ChevronsRight,
  Copy,
  ImagePlus,
  Maximize2,
  PanelRight,
  Plus,
  Smile,
  Trash2,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SequenceSpec } from "../sequences-api";
import type { PagePeekMode, TableCellData, TableColumn, TableRow } from "../types";
import { resolveCoverBackground } from "./color-utils";
import { ColumnManagerDialog } from "./column-manager-dialog";
import { NotionCellRenderer } from "./notion-cell-renderer";
import { NotionCoverPicker, NotionIconPicker } from "./notion-icon-cover-picker";
import { PropertyTypeIcon } from "./property-icons";

const NotionBlockEditor = lazy(() =>
  import("./notion-block-editor").then(({ NotionBlockEditor: Editor }) => ({
    default: Editor,
  })),
);

export interface NotionPagePeekProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  row: TableRow | null;
  columns: TableColumn[];
  tableName?: string;
  readOnly?: boolean;
  isDark?: boolean;
  sequences?: SequenceSpec[];
  onUpdateCell?: (rowId: string, columnId: string, value: TableCellData) => void;
  onUpdateNotes?: (rowId: string, notes: string) => void;
  onUpdateRowBlocks?: (rowId: string, blocks: unknown[], markdown: string) => void;
  onUpdateRowIcon?: (rowId: string, icon: string | undefined) => void;
  onUpdateRowCover?: (rowId: string, cover: string | undefined) => void;
  onUpdateColumn?: (column: TableColumn) => void;
  onAddColumn?: (column: TableColumn) => void;
  onDuplicateRow?: (rowId: string) => void;
  onDeleteRow?: (rowId: string) => void;
}

export function NotionPagePeek({
  open,
  onOpenChange,
  row,
  columns,
  tableName,
  readOnly = false,
  isDark = false,
  sequences = [],
  onUpdateCell,
  onUpdateNotes,
  onUpdateRowBlocks,
  onUpdateRowIcon,
  onUpdateRowCover,
  onUpdateColumn,
  onAddColumn,
  onDuplicateRow,
  onDeleteRow,
}: NotionPagePeekProps) {
  const [peekMode, setPeekMode] = useState<PagePeekMode>("side");
  const [addColOpen, setAddColOpen] = useState(false);

  const firstCol = columns[0];
  const primaryTitle = firstCol ? String(row?.cells[firstCol.id] ?? "") : "";
  const [titleInput, setTitleInput] = useState(primaryTitle);

  useEffect(() => {
    setTitleInput(primaryTitle);
  }, [row?.id, primaryTitle]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  if (!open || !row) return null;

  const coverBg = resolveCoverBackground(row.cover);
  const currentIcon = row.icon;

  const handleTitleBlur = () => {
    if (firstCol && onUpdateCell && titleInput !== primaryTitle) {
      onUpdateCell(row.id, firstCol.id, titleInput);
    }
  };

  const containerClasses =
    peekMode === "full"
      ? "inset-0 rounded-none"
      : peekMode === "center"
        ? "inset-y-24 left-1/2 -translate-x-1/2 w-[min(860px,calc(100vw-48px))] rounded-xl border border-line shadow-2xl"
        : "top-0 right-0 bottom-0 w-[min(640px,100vw)] border-l border-line shadow-2xl";

  return (
    <div className="fixed inset-0 z-50 flex">
      {/* Backdrop */}
      <div
        onClick={() => onOpenChange(false)}
        className={cn(
          "fixed inset-0 transition-opacity",
          peekMode === "side" ? "bg-black/20" : "bg-black/45 backdrop-blur-[2px]",
        )}
      />

      {/* Peek Surface */}
      <div
        className={cn(
          "fixed z-10 flex flex-col bg-[var(--notion-bg,var(--color-canvas))] text-primary overflow-hidden transition-[color,background-color,border-color,opacity,transform] duration-200",
          containerClasses,
        )}
      >
        {/* Notion Peek Top Bar */}
        <div className="flex h-44 shrink-0 items-center justify-between border-b border-line/60 px-14 select-none">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="flex size-26 items-center justify-center rounded-md text-secondary hover:bg-subtle hover:text-primary cursor-pointer"
              title="Close (Esc)"
            >
              <ChevronsRight className="size-15" />
            </button>

            <div className="flex items-center rounded-md border border-line/70 bg-subtle/40 p-2 gap-1">
              {(
                [
                  { id: "side", label: "Side peek", icon: <PanelRight className="size-12" /> },
                  { id: "center", label: "Center", icon: <Maximize2 className="size-11" /> },
                  { id: "full", label: "Full record", icon: <Maximize2 className="size-12" /> },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPeekMode(m.id)}
                  className={cn(
                    "inline-flex items-center gap-4 rounded px-6 py-2 text-[11px] font-medium transition-colors cursor-pointer",
                    peekMode === m.id
                      ? "bg-canvas text-primary"
                      : "text-secondary hover:text-primary",
                  )}
                >
                  {m.icon}
                  <span className="hidden sm:inline">{m.label}</span>
                </button>
              ))}
            </div>

            {tableName && (
              <span className="hidden md:inline text-caption text-secondary truncate max-w-[180px]">
                in <strong className="font-medium text-primary">{tableName}</strong>
              </span>
            )}
          </div>

          <div className="flex items-center gap-4">
            {!readOnly && onDuplicateRow && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  onDuplicateRow(row.id);
                  onOpenChange(false);
                }}
                className="gap-4 text-secondary hover:text-primary"
              >
                <Copy className="size-12" />
                <span>Duplicate</span>
              </Button>
            )}
            {!readOnly && onDeleteRow && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  onDeleteRow(row.id);
                  onOpenChange(false);
                }}
                className="gap-4 text-secondary hover:text-destructive"
              >
                <Trash2 className="size-12" />
                <span>Delete</span>
              </Button>
            )}
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="flex size-26 items-center justify-center rounded-md text-secondary hover:bg-subtle hover:text-primary cursor-pointer"
              aria-label="Close"
            >
              <X className="size-14" />
            </button>
          </div>
        </div>

        {/* Scrollable Page Canvas */}
        <div className="flex-1 overflow-y-auto">
          {/* Cover Banner */}
          {coverBg && (
            <div
              className="group/cover relative h-[150px] w-full shrink-0"
              style={{ background: coverBg }}
            >
              {!readOnly && onUpdateRowCover && (
                <div className="absolute right-16 bottom-10 flex items-center gap-6 opacity-0 group-hover/cover:opacity-100 transition-opacity">
                  <NotionCoverPicker
                    cover={row.cover}
                    onSelect={(c) => onUpdateRowCover(row.id, c)}
                    trigger={
                      <span className="inline-flex items-center gap-4 rounded-md bg-black/55 px-8 py-4 text-[11px] font-medium text-white hover:bg-black/70 backdrop-blur-xs cursor-pointer">
                        Change cover
                      </span>
                    }
                  />
                </div>
              )}
            </div>
          )}

          <div
            className={cn(
              "mx-auto flex flex-col gap-16 px-32 py-24",
              peekMode === "full" ? "max-w-[820px]" : "max-w-full",
            )}
          >
            {/* Page Controls + Icon + Title */}
            <div
              className={cn("group/header flex flex-col gap-6", coverBg && currentIcon && "-mt-44")}
            >
              {!readOnly && (
                <div className="flex items-center gap-8 opacity-0 group-hover/header:opacity-100 transition-opacity min-h-22">
                  {!currentIcon && onUpdateRowIcon && (
                    <NotionIconPicker
                      icon={currentIcon}
                      onSelect={(ic) => onUpdateRowIcon(row.id, ic)}
                      trigger={
                        <span className="inline-flex items-center gap-4 rounded px-6 py-2 text-[11px] text-secondary hover:bg-subtle hover:text-primary cursor-pointer">
                          <Smile className="size-12" />
                          <span>Add icon</span>
                        </span>
                      }
                    />
                  )}
                  {!coverBg && onUpdateRowCover && (
                    <NotionCoverPicker
                      cover={row.cover}
                      onSelect={(c) => onUpdateRowCover(row.id, c)}
                      trigger={
                        <span className="inline-flex items-center gap-4 rounded px-6 py-2 text-[11px] text-secondary hover:bg-subtle hover:text-primary cursor-pointer">
                          <ImagePlus className="size-12" />
                          <span>Add cover</span>
                        </span>
                      }
                    />
                  )}
                </div>
              )}

              <div className="flex items-center gap-12">
                {currentIcon && (
                  <NotionIconPicker
                    icon={currentIcon}
                    disabled={readOnly}
                    onSelect={(ic) => onUpdateRowIcon?.(row.id, ic)}
                    trigger={
                      <span className="flex size-56 items-center justify-center rounded-xl text-[42px] leading-none hover:bg-subtle/70 transition-colors cursor-pointer select-none">
                        {currentIcon}
                      </span>
                    }
                  />
                )}
                <input
                  type="text"
                  disabled={readOnly || !firstCol}
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  onBlur={handleTitleBlur}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  placeholder="Untitled"
                  className="w-full bg-transparent text-[32px] font-bold tracking-tight text-primary placeholder:text-secondary/35 outline-none"
                />
              </div>
            </div>

            {/* Notion 2-Column Property Table */}
            <div className="flex flex-col gap-2">
              {columns.map((col) => (
                <div
                  key={col.id}
                  className="grid grid-cols-12 items-center gap-8 rounded-md px-6 py-5 hover:bg-subtle/40 transition-colors"
                >
                  <div className="col-span-4 flex items-center gap-8 text-[12px] text-secondary truncate">
                    <PropertyTypeIcon type={col.type} className="size-14 shrink-0 text-secondary" />
                    <span className="truncate">{col.name}</span>
                  </div>
                  <div className="col-span-8 min-w-0">
                    <NotionCellRenderer
                      column={col}
                      rowId={row.id}
                      value={row.cells[col.id] ?? null}
                      readOnly={readOnly}
                      isDark={isDark}
                      sequences={sequences}
                      onChange={(val) => onUpdateCell?.(row.id, col.id, val)}
                      onUpdateColumn={onUpdateColumn}
                    />
                  </div>
                </div>
              ))}

              {!readOnly && onAddColumn && (
                <button
                  type="button"
                  onClick={() => setAddColOpen(true)}
                  className="mt-4 inline-flex w-fit items-center gap-6 rounded-md px-6 py-4 text-[12px] text-secondary hover:bg-subtle hover:text-primary cursor-pointer"
                >
                  <Plus className="size-13" />
                  <span>Add a property</span>
                </button>
              )}
            </div>

            <div className="h-px bg-line/60" />

            {/* Full Notion BlockNote Editor */}
            <div className="-mx-20 min-h-[260px]">
              <Suspense fallback={<div className="min-h-[260px] animate-pulse bg-subtle/30" />}>
                <NotionBlockEditor
                  docKey={row.id}
                  initialBlocks={row.blocks}
                  initialMarkdown={row.notes}
                  editable={!readOnly}
                  compact={peekMode === "side"}
                  sequences={sequences}
                  onChangeBlocks={(blocks, markdown) => {
                    if (onUpdateRowBlocks) {
                      onUpdateRowBlocks(row.id, blocks, markdown);
                    } else {
                      onUpdateNotes?.(row.id, markdown);
                    }
                  }}
                />
              </Suspense>
            </div>

            <div className="pt-8 border-t border-line/40 flex items-center justify-between text-[11px] text-secondary/70">
              <span className="font-mono">{row.id}</span>
              <span>Updated {new Date(row.updatedAt).toLocaleString()}</span>
            </div>
          </div>
        </div>
      </div>

      <ColumnManagerDialog
        open={addColOpen}
        onOpenChange={setAddColOpen}
        sequences={sequences}
        onSave={(newCol) => {
          onAddColumn?.(newCol);
          setAddColOpen(false);
        }}
      />
    </div>
  );
}

export default NotionPagePeek;
