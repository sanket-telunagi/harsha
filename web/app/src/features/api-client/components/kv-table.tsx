import {
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  LockOpen,
  Trash2,
} from "lucide-react";
import { memo, useCallback, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { VariableInput } from "./variables";

export interface KvRow {
  key: string;
  value: string;
  enabled: boolean;
  description?: string | null;
  secret?: boolean;
}

interface KvTableProps {
  rows: KvRow[];
  onChange: (rows: KvRow[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  descriptionPlaceholder?: string;
  readOnly?: boolean;
  /** Shows a third column for description */
  allowDescription?: boolean;
  /** Shows a per-row secret toggle; secret values render masked. */
  allowSecret?: boolean;
  /** Lets only the value of secret rows be edited, for read-only shared environments. */
  secretValuesOnly?: boolean;
  /** Hide the header row for borderless / seamless embedded tables */
  hideHeader?: boolean;
  /**
   * Borderless editor table (Hoppscotch-style): full-bleed grid, enable/delete
   * on the trailing edge. Always constrain width — never introduce horizontal scroll.
   */
  bare?: boolean;
}

const BLANK: KvRow = { key: "", value: "", enabled: true, description: "" };

function gridClass(allowDescription: boolean, allowSecret: boolean): string {
  if (allowDescription) {
    return allowSecret
      ? "grid-cols-[46px_minmax(120px,1fr)_minmax(130px,1.2fr)_minmax(120px,1fr)_34px_34px]"
      : "grid-cols-[46px_minmax(120px,1fr)_minmax(130px,1.2fr)_minmax(120px,1fr)_34px]";
  }
  return allowSecret
    ? "grid-cols-[46px_minmax(140px,1fr)_minmax(160px,1.4fr)_34px_34px]"
    : "grid-cols-[46px_minmax(140px,1fr)_minmax(160px,1.4fr)_34px]";
}

/** Always renders one trailing blank row; typing into it appends a real row. */
export function KvTable({
  rows,
  onChange,
  keyPlaceholder = "Key",
  valuePlaceholder = "Value",
  descriptionPlaceholder = "Description",
  readOnly = false,
  allowDescription = false,
  allowSecret = false,
  secretValuesOnly = false,
  hideHeader = false,
  bare = false,
}: KvTableProps) {
  const latest = useRef({ rows, onChange });
  latest.current = { rows, onChange };
  const update = useCallback((index: number, patch: Partial<KvRow>) => {
    const { rows: current, onChange: emit } = latest.current;
    if (index >= current.length) {
      emit([...current, { ...BLANK, ...patch }]);
      return;
    }
    const next = current.slice();
    next[index] = { ...next[index]!, ...patch };
    emit(next);
  }, []);
  const remove = useCallback((index: number) => {
    const { rows: current, onChange: emit } = latest.current;
    if (index >= current.length) {
      // It's the blank row, nothing to remove
      return;
    }
    emit(current.filter((_, i) => i !== index));
  }, []);

  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const handleDragStart = useCallback((e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = "move";
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDragOverIndex(index);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent, targetIndex: number) => {
      e.preventDefault();
      if (draggedIndex === null || draggedIndex === targetIndex) {
        setDraggedIndex(null);
        setDragOverIndex(null);
        return;
      }
      const { rows: current, onChange: emit } = latest.current;
      if (draggedIndex >= current.length || targetIndex >= current.length) {
        setDraggedIndex(null);
        setDragOverIndex(null);
        return;
      }
      const next = current.slice();
      const [moved] = next.splice(draggedIndex, 1);
      if (moved) {
        next.splice(targetIndex, 0, moved);
        emit(next);
      }
      setDraggedIndex(null);
      setDragOverIndex(null);
    },
    [draggedIndex],
  );

  const display = readOnly || secretValuesOnly ? rows : [...rows, BLANK];
  const cols = gridClass(allowDescription, allowSecret);

  return (
    <div
      className={cn(
        "w-full min-w-0 overflow-x-hidden",
        bare
          ? "overflow-hidden border-y border-line"
          : "overflow-hidden rounded-control border border-line",
      )}
    >
      {!hideHeader && (
        <div
          className={cn(
            "grid w-full min-w-0 items-stretch gap-0 border-b border-line bg-subtle/40 text-caption font-semibold uppercase tracking-wide text-secondary",
            cols,
          )}
        >
          <span className="border-r border-line" />
          <span className="flex min-w-0 items-center truncate px-10 py-6 text-[12px]">
            {keyPlaceholder}
          </span>
          <span className="flex min-w-0 items-center truncate border-l border-line px-10 py-6 text-[12px]">
            {valuePlaceholder}
          </span>
          {allowDescription && (
            <span className="flex min-w-0 items-center truncate border-l border-line px-10 py-6 text-[12px]">
              {descriptionPlaceholder}
            </span>
          )}
          {allowSecret && (
            <span
              className="flex items-center justify-center border-l border-line py-4 text-secondary"
              title="Secret variable"
            >
              <Lock className="size-11" />
            </span>
          )}
          <span className="border-l border-line" />
        </div>
      )}
      {display.map((row, index) => (
        <KvRowView
          key={index}
          index={index}
          row={row}
          isBlank={index >= rows.length}
          readOnly={readOnly}
          allowDescription={allowDescription}
          allowSecret={allowSecret}
          secretValuesOnly={secretValuesOnly}
          bare={bare}
          cols={cols}
          keyPlaceholder={keyPlaceholder}
          valuePlaceholder={valuePlaceholder}
          descriptionPlaceholder={descriptionPlaceholder}
          onUpdate={update}
          onRemove={remove}
          isDragging={draggedIndex === index}
          isDragOver={dragOverIndex === index}
          onDragStart={(e) => handleDragStart(e, index)}
          onDragOver={(e) => handleDragOver(e, index)}
          onDrop={(e) => handleDrop(e, index)}
        />
      ))}
      {display.length === 0 && (
        <div className="px-10 py-8 text-caption text-secondary">Nothing here yet.</div>
      )}
    </div>
  );
}

interface KvRowViewProps {
  index: number;
  row: KvRow;
  isBlank: boolean;
  readOnly: boolean;
  allowDescription?: boolean;
  allowSecret: boolean;
  secretValuesOnly: boolean;
  bare: boolean;
  cols: string;
  keyPlaceholder: string;
  valuePlaceholder: string;
  descriptionPlaceholder?: string;
  onUpdate: (index: number, patch: Partial<KvRow>) => void;
  onRemove: (index: number) => void;
  isDragging?: boolean;
  isDragOver?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
}

const cellInput =
  "h-full min-h-0 w-full border-0 bg-transparent px-10 font-mono text-[12px] leading-normal text-primary placeholder:text-placeholder/60 placeholder:font-sans placeholder:text-[12px] outline-none transition-colors focus:bg-subtle/40";

const KvRowView = memo(function KvRowView({
  index,
  row,
  isBlank,
  readOnly,
  allowDescription = false,
  allowSecret,
  secretValuesOnly,
  bare,
  cols,
  keyPlaceholder,
  valuePlaceholder,
  descriptionPlaceholder = "Description",
  onUpdate,
  onRemove,
  isDragging,
  isDragOver,
  onDragStart,
  onDragOver,
  onDrop,
}: KvRowViewProps) {
  const keyLocked = readOnly || secretValuesOnly;
  const valueLocked = readOnly || (secretValuesOnly && !row.secret);
  const [revealed, setRevealed] = useState(false);

  const effectiveKeyPlaceholder = keyPlaceholder;
  const effectiveDescPlaceholder = descriptionPlaceholder;

  return (
    <div
      draggable={bare && !isBlank && !keyLocked}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={cn(
        "group grid min-h-28 h-28 w-full min-w-0 items-stretch border-b border-line last:border-b-0 bg-canvas",
        cols,
        isDragOver && "shadow-[inset_0_2px_0_0_var(--color-line-focus)]",
        isDragging && "opacity-40",
        !row.enabled && !isBlank && "opacity-50",
      )}
    >
      <div className="flex h-full items-center justify-center gap-1 border-r border-line bg-canvas/30 px-3 text-secondary/40 select-none">
        {!isBlank && !keyLocked ? (
          <span
            className="flex size-14 shrink-0 cursor-grab items-center justify-center text-secondary/30 transition-colors hover:text-primary active:cursor-grabbing"
            title="Drag to reorder"
          >
            <GripVertical className="size-12" />
          </span>
        ) : (
          <span className="size-14 shrink-0" />
        )}
        <button
          type="button"
          disabled={keyLocked}
          title={row.enabled ? "Enabled (click to disable)" : "Disabled (click to enable)"}
          aria-pressed={row.enabled}
          onClick={() => onUpdate(index, { enabled: !row.enabled })}
          className={cn(
            "group/toggle flex size-22 shrink-0 items-center justify-center rounded-control transition-transform duration-100 active:scale-90 cursor-pointer",
            keyLocked && "opacity-50 pointer-events-none",
            isBlank && "opacity-60 hover:opacity-100",
          )}
        >
          {row.enabled ? (
            <CheckCircle2 className="size-15 shrink-0 text-emerald-500 dark:text-emerald-400 hover:text-emerald-600 transition-colors" />
          ) : (
            <Circle className="size-14 shrink-0 text-secondary/40 transition-colors hover:text-secondary" />
          )}
        </button>
      </div>

      <div className="flex h-full min-w-0 items-center">
        <VariableInput
          wrapperClassName="w-full h-full flex items-center"
          value={row.key}
          readOnly={keyLocked}
          placeholder={effectiveKeyPlaceholder}
          onChange={(e) => onUpdate(index, { key: e.target.value })}
          className={cellInput}
          spellCheck={false}
        />
      </div>
      <div className="relative flex h-full min-w-0 items-center border-l border-line">
        <VariableInput
          wrapperClassName="w-full h-full flex items-center"
          value={row.value}
          readOnly={valueLocked}
          type={row.secret && !revealed ? "password" : "text"}
          placeholder={row.secret && secretValuesOnly ? "Your private value" : valuePlaceholder}
          onChange={(e) => onUpdate(index, { value: e.target.value })}
          className={cn(cellInput, row.secret && "pr-30")}
          spellCheck={false}
          autoComplete="off"
        />
        {row.secret && !isBlank && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setRevealed((v) => !v)}
            title={revealed ? "Hide secret value" : "Reveal secret value"}
            className="absolute right-5 flex size-18 items-center justify-center rounded text-secondary/60 hover:text-primary transition-colors cursor-pointer"
          >
            {revealed ? <EyeOff className="size-12" /> : <Eye className="size-12" />}
          </button>
        )}
      </div>
      {allowDescription && (
        <div className="flex h-full min-w-0 items-center border-l border-line">
          <input
            value={row.description ?? ""}
            readOnly={readOnly}
            placeholder={effectiveDescPlaceholder}
            onChange={(e) => onUpdate(index, { description: e.target.value })}
            className={cn(cellInput, "font-sans")}
            spellCheck={false}
          />
        </div>
      )}
      {allowSecret && (
        <div className="flex h-full items-center justify-center border-l border-line">
          {(
            <button
              type="button"
              disabled={keyLocked}
              title={
                row.secret
                  ? "Secret: encrypted & stored per user (click to make public)"
                  : "Mark as secret (encrypted & stored per user)"
              }
              onClick={() => onUpdate(index, { secret: !row.secret })}
              className={cn(
                "group/secret flex size-20 items-center justify-center rounded-control transition-transform duration-100 active:scale-90 cursor-pointer",
                keyLocked && "opacity-50 pointer-events-none",
                row.secret
                  ? "text-[#b45309] hover:text-[#92400e]"
                  : "text-secondary/40 hover:text-secondary",
              )}
            >
              {row.secret ? (
                <Lock className="size-13 transition-transform group-hover/secret:scale-105" />
              ) : (
                <LockOpen className="size-13 transition-transform group-hover/secret:scale-105" />
              )}
            </button>
          )}
        </div>
      )}
      <div className="flex h-full items-center justify-center border-l border-line">
        {!keyLocked ? (
          <button
            type="button"
            className={cn(
              "group/trash flex size-22 items-center justify-center rounded-control text-secondary/40 transition-colors hover:text-rose-500 hover:bg-rose-500/10 active:scale-90 cursor-pointer",
              isBlank && "opacity-40 hover:opacity-100",
            )}
            title={isBlank ? "Clear row" : "Remove parameter"}
            onClick={() => onRemove(index)}
          >
            <Trash2 className="size-13 transition-transform group-hover/trash:scale-105" />
          </button>
        ) : null}
      </div>
    </div>
  );
});
