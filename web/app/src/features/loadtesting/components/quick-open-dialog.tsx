import { Columns2, FileCode2, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { UiSdkModal } from "@/components/ui-sdk/dialog";
import { cn } from "@/lib/utils";
import type { ProjectFileView } from "../api";
import { detectFormat } from "../engine-registry";

export interface QuickOpenDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  files: ProjectFileView[];
  activeFileId: string | null;
  onOpenFile: (file: ProjectFileView, split?: boolean) => void;
}

/**
 * Keyboard-first Quick Open (`Ctrl+P`) file switcher for large load test projects.
 * Supports Arrow navigation, Enter to open, and Shift+Enter to open in a side split.
 */
export function QuickOpenDialog({
  open,
  onOpenChange,
  files,
  activeFileId,
  onOpenFile,
}: QuickOpenDialogProps) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files;
    return files
      .filter((f) => f.path.toLowerCase().includes(q))
      .sort((a, b) => {
        const aName = (a.path.split("/").pop() ?? "").toLowerCase();
        const bName = (b.path.split("/").pop() ?? "").toLowerCase();
        return (
          Number(bName.startsWith(q)) - Number(aName.startsWith(q)) || a.path.localeCompare(b.path)
        );
      });
  }, [files, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  const choose = (file: ProjectFileView | undefined, split = false) => {
    if (!file) return;
    onOpenFile(file, split);
    onOpenChange(false);
  };

  return (
    <UiSdkModal
      open={open}
      onOpenChange={onOpenChange}
      title="Quick open file"
      className="!max-w-[520px] !h-auto overflow-hidden"
    >
      <div className="flex flex-col bg-canvas">
        <div className="flex items-center gap-8 border-b border-line px-14 py-10">
          <Search className="size-15 shrink-0 text-secondary" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex((i) => Math.min(matches.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(matches[index], e.shiftKey);
              }
            }}
            placeholder="Jump to scenario, module, or data file…"
            aria-label="Search project files"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-primary placeholder:text-secondary focus:outline-none"
          />
          <button
            type="button"
            aria-label="Close quick open"
            onClick={() => onOpenChange(false)}
            className="flex size-22 cursor-pointer items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary"
          >
            <X className="size-13" />
          </button>
        </div>

        <ul
          role="listbox"
          aria-label="Matching project files"
          className="max-h-320 overflow-y-auto p-6"
        >
          {matches.length === 0 ? (
            <li className="px-10 py-20 text-center text-caption text-secondary">
              No files match &ldquo;{query}&rdquo;.
            </li>
          ) : (
            matches.map((file, i) => {
              const fmt = detectFormat(file.path, file.kind);
              const name = file.path.split("/").pop() ?? file.path;
              const folder = file.path.includes("/")
                ? file.path.slice(0, file.path.lastIndexOf("/"))
                : "";
              const selected = i === index;
              return (
                <li
                  key={file.id}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setIndex(i)}
                  className={cn(
                    "group flex cursor-pointer items-center gap-8 rounded-md px-10 py-7 text-caption transition-colors",
                    selected ? "bg-subtle text-primary" : "text-secondary hover:bg-subtle/60",
                  )}
                  onClick={() => choose(file, false)}
                >
                  <span
                    className={cn(
                      "w-32 shrink-0 font-mono text-[10px] font-semibold",
                      fmt.badgeColor,
                    )}
                  >
                    {fmt.shortBadge}
                  </span>
                  <FileCode2 className="size-13 shrink-0 opacity-60" />
                  <span className="font-medium text-primary">{name}</span>
                  {folder && (
                    <span className="truncate font-mono text-[11px] opacity-65">{folder}</span>
                  )}
                  {file.id === activeFileId && (
                    <span className="ml-auto rounded border border-line bg-canvas px-5 py-1 text-[10px] text-secondary">
                      open
                    </span>
                  )}
                  <button
                    type="button"
                    title="Open in split right (Shift+Enter)"
                    aria-label={`Split open ${name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      choose(file, true);
                    }}
                    className={cn(
                      "flex size-20 shrink-0 items-center justify-center rounded text-secondary opacity-0 hover:bg-canvas hover:text-primary group-hover:opacity-100",
                      file.id !== activeFileId && "ml-auto",
                    )}
                  >
                    <Columns2 className="size-12" />
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <div className="flex items-center justify-between border-t border-line bg-subtle/30 px-12 py-6 text-[10.5px] text-secondary">
          <span>↑↓ navigate · Enter open · Shift+Enter split right</span>
          <span className="font-mono">{matches.length} files</span>
        </div>
      </div>
    </UiSdkModal>
  );
}
