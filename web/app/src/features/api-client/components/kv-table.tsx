import {
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  FileCheck2,
  FileWarning,
  GripVertical,
  Lock,
  LockOpen,
  Paperclip,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { memo, useCallback, useId, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { formatBytes } from "../model";
import { TABLE_CELL_CLASS, TABLE_HEADER_CELL_CLASS, TABLE_ROW_CLASS } from "./panel-chrome";
import { VariableInput } from "./variables";

const MAX_FORM_FILE_BYTES = 8 * 1024 * 1024;

export interface KvRow {
  key: string;
  value: string;
  enabled: boolean;
  description?: string | null;
  secret?: boolean;
  type?: "text" | "file";
  src?: string | null;
  content_type?: string | null;
  file_data?: string | null;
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
  /** Lets rows switch between Text and File values (for multipart/form-data). */
  allowFile?: boolean;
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
  allowFile = false,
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
        bare ? "overflow-hidden" : "overflow-hidden rounded-control border border-line",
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
          <span className={cn(TABLE_HEADER_CELL_CLASS, "truncate")}>{keyPlaceholder}</span>
          <span className={cn(TABLE_HEADER_CELL_CLASS, "truncate border-l border-line")}>
            {valuePlaceholder}
          </span>
          {allowDescription && (
            <span className={cn(TABLE_HEADER_CELL_CLASS, "truncate border-l border-line")}>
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
          allowFile={allowFile}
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
        <div className="px-12 py-8 text-caption text-secondary">Nothing here yet.</div>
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
  allowFile?: boolean;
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
  allowFile = false,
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
  const fileInputRef = useRef<HTMLInputElement>(null);

  const effectiveKeyPlaceholder = keyPlaceholder;
  const effectiveDescPlaceholder = descriptionPlaceholder;
  const isFileRow = allowFile && row.type === "file";

  const pickRowFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FORM_FILE_BYTES) {
      toast.error("File too large", `Form files must be 8 MB or smaller (${file.name} is ${formatBytes(file.size)}).`);
      return;
    }
    const buffer = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < buffer.length; i += 0x8000) {
      binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
    }
    onUpdate(index, {
      type: "file",
      value: file.name,
      src: file.name,
      content_type: file.type || "application/octet-stream",
      file_data: btoa(binary),
    });
  };
  const descId = useId();

  return (
    <div
      draggable={bare && !isBlank && !keyLocked}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={cn(
        "group grid min-h-28 w-full min-w-0 items-stretch bg-canvas",
        TABLE_ROW_CLASS,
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
        {allowFile && !keyLocked && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() =>
              onUpdate(
                index,
                isFileRow
                  ? { type: "text", src: null, content_type: null, file_data: null, value: "" }
                  : { type: "file", value: row.src || "" },
              )
            }
            title={isFileRow ? "Switch field to Text" : "Switch field to File upload"}
            className={cn(
              "mr-6 inline-flex h-20 shrink-0 cursor-pointer items-center gap-3 rounded px-5 text-[10.5px] font-medium transition-colors",
              isFileRow
                ? "bg-action/12 text-action hover:bg-action/20"
                : "text-secondary/70 hover:bg-subtle hover:text-primary",
            )}
          >
            {isFileRow ? <Paperclip className="size-10" /> : null}
            <span>{isFileRow ? "File" : "Text"}</span>
          </button>
        )}
      </div>
      <div className="relative flex h-full min-w-0 items-center border-l border-line">
        {isFileRow ? (
          <div className="flex h-full w-full min-w-0 items-center gap-6 px-8 py-3">
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                void pickRowFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {row.file_data ? (
              <div className="flex min-w-0 flex-1 items-center gap-6">
                <span className="inline-flex min-w-0 flex-1 items-center gap-5 rounded bg-subtle/70 px-7 py-2 text-[11.5px] text-primary">
                  <FileCheck2 className="size-12 shrink-0 text-emerald-500" />
                  <span className="truncate font-mono">{row.src || row.value || "file"}</span>
                  <span className="shrink-0 text-[10.5px] text-secondary tabular-nums">
                    {formatBytes(Math.floor((row.file_data.length * 3) / 4))}
                  </span>
                </span>
                {!valueLocked && (
                  <>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="shrink-0 cursor-pointer rounded px-5 py-2 text-[11px] font-medium text-secondary hover:bg-subtle hover:text-primary"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdate(index, { file_data: null, src: null, content_type: null, value: "" })
                      }
                      title="Remove attached file"
                      className="flex size-18 shrink-0 cursor-pointer items-center justify-center rounded text-secondary hover:bg-subtle hover:text-primary"
                    >
                      <X className="size-11" />
                    </button>
                  </>
                )}
              </div>
            ) : (
              <button
                type="button"
                disabled={valueLocked}
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  "inline-flex min-w-0 max-w-full cursor-pointer items-center gap-6 rounded border border-dashed px-8 py-3 text-[11.5px] transition-colors",
                  row.src
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15"
                    : "border-line bg-subtle/30 text-secondary hover:border-primary/40 hover:bg-subtle hover:text-primary",
                )}
                title={
                  row.src
                    ? `Postman file "${row.src}" — select local file to attach bytes`
                    : "Select file to upload"
                }
              >
                {row.src ? (
                  <FileWarning className="size-12 shrink-0" />
                ) : (
                  <UploadCloud className="size-12 shrink-0" />
                )}
                <span className="truncate">
                  {row.src ? `${row.src.split(/[\\/]/).pop()} (attach file)` : "Select file…"}
                </span>
              </button>
            )}
          </div>
        ) : (
          <>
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
          </>
        )}
      </div>
      {allowDescription && (
        <div className="flex h-full min-w-0 items-center border-l border-line">
          <input
            id={descId}
            name={descId}
            value={row.description ?? ""}
            readOnly={readOnly}
            placeholder={effectiveDescPlaceholder}
            aria-label={effectiveDescPlaceholder}
            onChange={(e) => onUpdate(index, { description: e.target.value })}
            className={cn(cellInput, "font-sans")}
            spellCheck={false}
          />
        </div>
      )}
      {allowSecret && (
        <div className="flex h-full items-center justify-center border-l border-line">
          {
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
          }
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
