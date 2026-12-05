import {
  ArrowDown,
  ArrowUp,
  Braces,
  Check,
  Copy,
  CornerDownLeft,
  Database,
  Eye,
  FileCode,
  FileSpreadsheet,
  FileText,
  Filter,
  RotateCcw,
  Table,
  X,
} from "lucide-react";
import React, { useEffect, useMemo, useRef } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import type { CopyFormat } from "./copy-formatters";

export interface ContextMenuPosition {
  x: number;
  y: number;
}

export interface TableContextMenuProps {
  position: ContextMenuPosition | null;
  onClose: () => void;
  selectionSummary: string;
  hasSingleCell: boolean;
  canKeyValue: boolean;
  onCopyFormat: (format: CopyFormat) => void;
  onInspectCell?: () => void;
  onClearSelection: () => void;
  currentColName?: string;
  onSortAsc?: () => void;
  onSortDesc?: () => void;
  onClearSort?: () => void;
  isSortedAsc?: boolean;
  isSortedDesc?: boolean;
  onFilterColumn?: () => void;
}

export function TableContextMenu({
  position,
  onClose,
  selectionSummary,
  hasSingleCell,
  canKeyValue,
  onCopyFormat,
  onInspectCell,
  onClearSelection,
  currentColName,
  onSortAsc,
  onSortDesc,
  onClearSort,
  isSortedAsc,
  isSortedDesc,
  onFilterColumn,
}: TableContextMenuProps) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const [inlineSubmenu, setInlineSubmenu] = React.useState<"sql" | "json" | null>(null);

  // Viewport-aware clamped coordinates for sub-millisecond accurate placement
  const safePosition = useMemo(() => {
    if (!position) return null;
    if (typeof window === "undefined") return position;

    const menuWidth = 230;
    const menuHeight = 310;
    const screenWidth = window.innerWidth;
    const screenHeight = window.innerHeight;

    let x = position.x;
    let y = position.y;

    if (x + menuWidth > screenWidth - 12) {
      x = Math.max(12, screenWidth - menuWidth - 12);
    }
    if (y + menuHeight > screenHeight - 12) {
      y = Math.max(12, y - menuHeight);
    }

    return { x, y };
  }, [position]);

  const submenuSide = useMemo<"left" | "right">(() => {
    if (!safePosition || typeof window === "undefined") return "right";
    return safePosition.x > window.innerWidth - 440 ? "left" : "right";
  }, [safePosition]);

  const handleSelect = (format: CopyFormat) => {
    onCopyFormat(format);
    onClose();
  };

  if (!position || !safePosition) return null;

  return (
    <div
      ref={triggerRef}
      style={{
        position: "fixed",
        left: `${safePosition.x}px`,
        top: `${safePosition.y}px`,
        zIndex: 50,
      }}
    >
      <DropdownMenu open={Boolean(position)} onOpenChange={(open) => !open && onClose()}>
        <DropdownMenuContent
          align="start"
          className="w-230 select-none rounded-control border border-line bg-canvas p-4 text-[12px] shadow-2xl backdrop-blur-md animate-in fade-in-0 zoom-in-95 duration-100 overflow-visible"
        >
          {/* Header with selection info */}
          <div className="flex items-center justify-between border-b border-line px-6 pb-4 mb-3 text-[11px] font-semibold text-secondary">
            <span className="truncate">{selectionSummary}</span>
            <button
              type="button"
              onClick={onClose}
              className="text-placeholder hover:text-primary transition-colors ml-4 p-2 rounded hover:bg-subtle"
              title="Close menu"
            >
              <X className="size-12" />
            </button>
          </div>

          <div className="flex flex-col gap-1">
            {/* Default Copy */}
            <DropdownMenuItem
              onClick={() => handleSelect("tsv")}
              className="gap-8 text-[12px] cursor-pointer"
            >
              <Copy className="size-13 text-secondary" />
              <span className="flex-1">Copy</span>
              <DropdownMenuShortcut>Ctrl+C</DropdownMenuShortcut>
            </DropdownMenuItem>

            {/* Copy as CSV */}
            <DropdownMenuItem
              onClick={() => handleSelect("csv")}
              className="gap-8 text-[12px] cursor-pointer"
            >
              <FileSpreadsheet className="size-13 text-secondary" />
              <span>Copy as CSV</span>
            </DropdownMenuItem>

            {/* Copy as SQL Submenu */}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger
                onClick={() => setInlineSubmenu((prev) => (prev === "sql" ? null : "sql"))}
                className="gap-8 text-[12px] cursor-pointer"
              >
                <Database className="size-13 text-secondary" />
                <span>Copy as SQL</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                side={submenuSide}
                className="w-190 bg-canvas border border-line shadow-2xl p-4"
              >
                <DropdownMenuLabel className="text-[10px] text-secondary">
                  SQL Clauses
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => handleSelect("sql-in")}
                  className="gap-6 text-[12px] cursor-pointer"
                  title="IN ('val1', 'val2') or tuple (col1, col2) IN (...)"
                >
                  <FileCode className="size-12 text-indigo-400" />
                  <span>IN (...) Clause</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => handleSelect("sql-insert")}
                  className="gap-6 text-[12px] cursor-pointer"
                  title="INSERT INTO table (columns) VALUES (...)"
                >
                  <Database className="size-12 text-indigo-400" />
                  <span>INSERT Statements</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => handleSelect("sql-values")}
                  className="gap-6 text-[12px] cursor-pointer"
                  title="VALUES (...), (...)"
                >
                  <Table className="size-12 text-indigo-400" />
                  <span>VALUES Clause</span>
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>

            {inlineSubmenu === "sql" && (
              <div className="flex flex-col gap-1 pl-18 py-2 border-l-2 border-indigo-500/40 ml-12 my-1 bg-subtle/20 rounded-r">
                <div
                  onClick={() => handleSelect("sql-in")}
                  className="flex items-center gap-6 py-4 px-6 text-[11px] hover:bg-subtle hover:text-primary rounded cursor-pointer transition-colors"
                  title="IN ('val1', 'val2') or tuple (col1, col2) IN (...)"
                >
                  <FileCode className="size-12 text-indigo-400" />
                  <span>IN (...) Clause</span>
                </div>
                <div
                  onClick={() => handleSelect("sql-insert")}
                  className="flex items-center gap-6 py-4 px-6 text-[11px] hover:bg-subtle hover:text-primary rounded cursor-pointer transition-colors"
                  title="INSERT INTO table (columns) VALUES (...)"
                >
                  <Database className="size-12 text-indigo-400" />
                  <span>INSERT Statements</span>
                </div>
                <div
                  onClick={() => handleSelect("sql-values")}
                  className="flex items-center gap-6 py-4 px-6 text-[11px] hover:bg-subtle hover:text-primary rounded cursor-pointer transition-colors"
                  title="VALUES (...), (...)"
                >
                  <Table className="size-12 text-indigo-400" />
                  <span>VALUES Clause</span>
                </div>
              </div>
            )}

            {/* Copy as JSON Submenu */}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger
                onClick={() => setInlineSubmenu((prev) => (prev === "json" ? null : "json"))}
                className="gap-8 text-[12px] cursor-pointer"
              >
                <Braces className="size-13 text-secondary" />
                <span>Copy as JSON</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                side={submenuSide}
                className="w-190 bg-canvas border border-line shadow-2xl p-4"
              >
                <DropdownMenuLabel className="text-[10px] text-secondary">
                  JSON Structure
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => handleSelect("json-objects")}
                  className="gap-6 text-[12px] cursor-pointer"
                >
                  <Braces className="size-12 text-amber-500" />
                  <span>Array of Objects</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => handleSelect("json-matrix")}
                  className="gap-6 text-[12px] cursor-pointer"
                >
                  <Table className="size-12 text-amber-500" />
                  <span>2D Matrix [[...]]</span>
                </DropdownMenuItem>
                {canKeyValue && (
                  <DropdownMenuItem
                    onClick={() => handleSelect("json-kv")}
                    className="gap-6 text-[12px] cursor-pointer"
                  >
                    <FileText className="size-12 text-amber-500" />
                    <span>Key-Value Map</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>

            {inlineSubmenu === "json" && (
              <div className="flex flex-col gap-1 pl-18 py-2 border-l-2 border-amber-500/40 ml-12 my-1 bg-subtle/20 rounded-r">
                <div
                  onClick={() => handleSelect("json-objects")}
                  className="flex items-center gap-6 py-4 px-6 text-[11px] hover:bg-subtle hover:text-primary rounded cursor-pointer transition-colors"
                >
                  <Braces className="size-12 text-amber-500" />
                  <span>Array of Objects</span>
                </div>
                <div
                  onClick={() => handleSelect("json-matrix")}
                  className="flex items-center gap-6 py-4 px-6 text-[11px] hover:bg-subtle hover:text-primary rounded cursor-pointer transition-colors"
                >
                  <Table className="size-12 text-amber-500" />
                  <span>2D Matrix [[...]]</span>
                </div>
                {canKeyValue && (
                  <div
                    onClick={() => handleSelect("json-kv")}
                    className="flex items-center gap-6 py-4 px-6 text-[11px] hover:bg-subtle hover:text-primary rounded cursor-pointer transition-colors"
                  >
                    <FileText className="size-12 text-amber-500" />
                    <span>Key-Value Map</span>
                  </div>
                )}
              </div>
            )}

            {/* Copy as Markdown */}
            <DropdownMenuItem
              onClick={() => handleSelect("markdown")}
              className="gap-8 text-[12px] cursor-pointer"
            >
              <FileText className="size-13 text-secondary" />
              <span>Copy as Markdown Table</span>
            </DropdownMenuItem>

            {/* Copy as HTML Table */}
            <DropdownMenuItem
              onClick={() => handleSelect("html")}
              className="gap-8 text-[12px] cursor-pointer"
            >
              <Table className="size-13 text-secondary" />
              <span>Copy as Rich HTML Table</span>
            </DropdownMenuItem>

            {onSortAsc && onSortDesc && (
              <>
                <DropdownMenuSeparator className="my-2" />
                {currentColName && (
                  <DropdownMenuLabel className="px-6 py-2 text-[10px] uppercase font-semibold text-secondary truncate">
                    Column: {currentColName}
                  </DropdownMenuLabel>
                )}
                <DropdownMenuItem
                  onClick={() => {
                    onSortAsc();
                    onClose();
                  }}
                  className={`gap-8 text-[12px] cursor-pointer ${
                    isSortedAsc ? "bg-subtle/80 font-semibold text-primary" : ""
                  }`}
                >
                  <ArrowUp className="size-13 text-secondary" />
                  <span className="flex-1">Sort Ascending</span>
                  {isSortedAsc && <Check className="size-12 text-action stroke-[2.5]" />}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    onSortDesc();
                    onClose();
                  }}
                  className={`gap-8 text-[12px] cursor-pointer ${
                    isSortedDesc ? "bg-subtle/80 font-semibold text-primary" : ""
                  }`}
                >
                  <ArrowDown className="size-13 text-secondary" />
                  <span className="flex-1">Sort Descending</span>
                  {isSortedDesc && <Check className="size-12 text-action stroke-[2.5]" />}
                </DropdownMenuItem>
                {onClearSort && (isSortedAsc || isSortedDesc) && (
                  <DropdownMenuItem
                    onClick={() => {
                      onClearSort();
                      onClose();
                    }}
                    className="gap-8 text-[12px] text-secondary hover:text-primary cursor-pointer"
                  >
                    <RotateCcw className="size-13" />
                    <span className="flex-1">Clear Sort</span>
                  </DropdownMenuItem>
                )}
                {onFilterColumn && (
                  <DropdownMenuItem
                    onClick={() => {
                      onFilterColumn();
                      onClose();
                    }}
                    className="gap-8 text-[12px] cursor-pointer"
                  >
                    <Filter className="size-13 text-secondary" />
                    <span className="flex-1">Filter Column...</span>
                  </DropdownMenuItem>
                )}
              </>
            )}

            <DropdownMenuSeparator className="my-2" />

            {/* Inspect Single Cell */}
            {hasSingleCell && onInspectCell && (
              <DropdownMenuItem
                onClick={() => {
                  onInspectCell();
                  onClose();
                }}
                className="gap-8 text-[12px] cursor-pointer"
              >
                <Eye className="size-13 text-secondary" />
                <span>Inspect Cell Details</span>
              </DropdownMenuItem>
            )}

            {/* Clear Selection */}
            <DropdownMenuItem
              onClick={() => {
                onClearSelection();
                onClose();
              }}
              className="gap-8 text-[12px] text-secondary hover:text-primary cursor-pointer"
            >
              <CornerDownLeft className="size-13" />
              <span className="flex-1">Deselect</span>
              <DropdownMenuShortcut>Esc</DropdownMenuShortcut>
            </DropdownMenuItem>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
