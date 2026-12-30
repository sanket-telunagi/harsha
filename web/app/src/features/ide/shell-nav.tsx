import {
  ChevronRight,
  FilePlus,
  FileText,
  Folder,
  Play,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import type { IdeFile } from "./workspace-files";

type MenuEntry = {
  id: string;
  label: string;
  shortcut?: string;
};

interface TreeFolderAcc {
  folders: Map<string, TreeFolderAcc>;
  files: IdeFile[];
}

function buildFolderTree(files: IdeFile[], filterQuery: string): TreeFolderAcc {
  const q = filterQuery.trim().toLowerCase();
  const visibleFiles = q
    ? files.filter((f) => f.path.toLowerCase().includes(q) || f.name.toLowerCase().includes(q))
    : files;
  const root: TreeFolderAcc = { folders: new Map(), files: [] };
  for (const file of visibleFiles) {
    const parts = file.path.split("/");
    let curr = root;
    for (const segment of parts.slice(0, -1)) {
      let next = curr.folders.get(segment);
      if (!next) {
        next = { folders: new Map(), files: [] };
        curr.folders.set(segment, next);
      }
      curr = next;
    }
    curr.files.push(file);
  }
  return root;
}

function TreeBranch({
  acc,
  prefix,
  depth,
  activeFilePath,
  onSelectFile,
}: {
  acc: TreeFolderAcc;
  prefix: string;
  depth: number;
  activeFilePath: string | null;
  onSelectFile: (path: string) => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const folders = Array.from(acc.folders.entries()).sort(([a], [b]) => a.localeCompare(b));
  const files = [...acc.files].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      {folders.map(([name, child]) => {
        const key = prefix ? `${prefix}/${name}` : name;
        const isCollapsed = Boolean(collapsed[key]);
        return (
          <div key={`dir:${key}`}>
            <button
              type="button"
              onClick={() => setCollapsed((p) => ({ ...p, [key]: !p[key] }))}
              style={{ paddingLeft: 6 + depth * 12 }}
              className="flex h-26 w-full items-center gap-6 rounded-md pr-8 text-left text-[12px] text-secondary hover:bg-subtle hover:text-primary cursor-pointer"
            >
              <ChevronRight
                className={cn(
                  "size-12 shrink-0 transition-transform duration-120",
                  !isCollapsed && "rotate-90",
                )}
              />
              <Folder className="size-13 shrink-0" />
              <span className="min-w-0 truncate">{name}</span>
            </button>
            {!isCollapsed && (
              <TreeBranch
                acc={child}
                prefix={key}
                depth={depth + 1}
                activeFilePath={activeFilePath}
                onSelectFile={onSelectFile}
              />
            )}
          </div>
        );
      })}
      {files.map((file) => {
        const isDirty = file.content !== file.savedContent;
        const isSelected = file.path === activeFilePath;
        return (
          <button
            key={file.path}
            type="button"
            onClick={() => onSelectFile(file.path)}
            style={{ paddingLeft: 20 + depth * 12 }}
            className={cn(
              "flex h-26 w-full items-center gap-6 rounded-md pr-8 text-left text-[12px] cursor-pointer",
              isSelected
                ? "bg-subtle font-medium text-primary"
                : "text-secondary hover:bg-subtle/70 hover:text-primary",
            )}
          >
            <FileText className="size-13 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
            {isDirty && (
              <span
                aria-label="Unsaved changes"
                className="size-6 shrink-0 rounded-full bg-primary"
              />
            )}
          </button>
        );
      })}
    </>
  );
}

export interface IdeShellNavProps {
  files: IdeFile[];
  activeFilePath: string | null;
  showExplorer: boolean;
  onSelectFile: (path: string) => void;
  onAction: (actionId: string) => void;
  children: ReactNode;
}

export function IdeShellNav({
  files,
  activeFilePath,
  showExplorer,
  onSelectFile,
  onAction,
  children,
}: IdeShellNavProps) {
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [paletteIdx, setPaletteIdx] = useState(0);
  const [treeFilter, setTreeFilter] = useState("");
  const paletteInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if ((mod && e.key.toLowerCase() === "p") || e.key === "F1") {
        e.preventDefault();
        setIsPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (isPaletteOpen) {
      setPaletteQuery("");
      setPaletteIdx(0);
      requestAnimationFrame(() => paletteInputRef.current?.focus());
    }
  }, [isPaletteOpen]);

  const menus: { label: string; groups: MenuEntry[][] }[] = useMemo(
    () => [
      {
        label: "File",
        groups: [
          [
            { id: "new-file", label: "New File", shortcut: "⌥N" },
            { id: "quick-open", label: "Quick Open File…", shortcut: "⌘P" },
          ],
          [
            { id: "save", label: "Save", shortcut: "⌘S" },
            { id: "save-all", label: "Save All", shortcut: "⇧⌘S" },
            { id: "download-file", label: "Download Active File" },
          ],
          [
            { id: "close-editor", label: "Close Editor", shortcut: "⌥W" },
            { id: "delete-file", label: "Delete Active File" },
            { id: "refresh-workspace", label: "Reload Files from Disk" },
          ],
        ],
      },
      {
        label: "Edit",
        groups: [
          [
            { id: "undo", label: "Undo", shortcut: "⌘Z" },
            { id: "redo", label: "Redo", shortcut: "⇧⌘Z" },
          ],
          [
            { id: "find", label: "Find in File", shortcut: "⌘F" },
            { id: "format", label: "Format Document", shortcut: "⇧⌥F" },
          ],
          [
            { id: "go-to-definition", label: "Go to Definition", shortcut: "F12" },
            { id: "find-references", label: "Find References" },
          ],
        ],
      },
      {
        label: "View",
        groups: [
          [{ id: "command-palette", label: "Command Palette", shortcut: "⇧⌘P" }],
          [
            { id: "toggle-explorer", label: "Toggle Explorer", shortcut: "⌥E" },
            { id: "toggle-inspector", label: "Toggle Inspector", shortcut: "⌥I" },
            { id: "toggle-terminal", label: "Toggle Terminal", shortcut: "⌃`" },
          ],
          [{ id: "toggle-zen", label: "Zen Mode", shortcut: "⌥Z" }],
        ],
      },
      {
        label: "Window",
        groups: [
          [
            { id: "next-tab", label: "Next Tab" },
            { id: "prev-tab", label: "Previous Tab" },
            { id: "close-others", label: "Close Other Tabs" },
          ],
        ],
      },
      {
        label: "Help",
        groups: [
          [
            { id: "terminal-help", label: "Terminal Commands" },
            { id: "run-active", label: "Run Active File", shortcut: "⌘↵" },
            { id: "build-ui", label: "Build Plugin UI" },
            { id: "deploy-plugin", label: "Build & Use as Private Plugin" },
            { id: "about-ide", label: "About Harsha IDE" },
          ],
        ],
      },
    ],
    [],
  );

  const tree = useMemo(() => buildFolderTree(files, treeFilter), [files, treeFilter]);
  const hasVisibleFiles = tree.files.length > 0 || tree.folders.size > 0;

  const paletteEntries = useMemo(() => {
    const commands = [
      { id: "cmd:new-file", label: "File: New File" },
      { id: "cmd:save", label: "File: Save Active File" },
      { id: "cmd:save-all", label: "File: Save All Files" },
      { id: "cmd:download-file", label: "File: Download Active File" },
      { id: "cmd:format", label: "Editor: Format Document" },
      { id: "cmd:find", label: "Editor: Find in Active File" },
      { id: "cmd:run-active", label: "Run: Execute Active File" },
      { id: "cmd:toggle-explorer", label: "View: Toggle Explorer Sidebar" },
      { id: "cmd:toggle-inspector", label: "View: Toggle Properties Inspector" },
      { id: "cmd:toggle-terminal", label: "View: Toggle Bottom Terminal" },
      { id: "cmd:toggle-zen", label: "View: Toggle Zen Mode" },
      { id: "cmd:reset-workspace", label: "Workspace: Reset Demo Files" },
    ];
    const all = [...files.map((f) => ({ id: `file:${f.path}`, label: f.path })), ...commands];
    const q = paletteQuery.trim().toLowerCase();
    return q ? all.filter((e) => e.label.toLowerCase().includes(q)) : all;
  }, [files, paletteQuery]);

  const selectPalette = (id: string) => {
    setIsPaletteOpen(false);
    if (id.startsWith("file:")) onSelectFile(id.slice("file:".length));
    else if (id.startsWith("cmd:")) onAction(id.slice("cmd:".length));
  };

  const handleMenuAction = (id: string) => {
    if (id === "command-palette" || id === "quick-open") {
      setIsPaletteOpen(true);
      return;
    }
    onAction(id);
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-canvas">
      {/* Menu Bar */}
      <div
        role="menubar"
        aria-label="IDE menu bar"
        className="flex h-36 shrink-0 items-center justify-between border-b border-line bg-canvas px-10"
      >
        <div className="flex items-center gap-2">
          {menus.map((menu) => (
            <DropdownMenu key={menu.label}>
              <DropdownMenuTrigger className="inline-flex h-26 items-center rounded-md px-8 text-label text-secondary hover:bg-subtle hover:text-primary cursor-pointer">
                {menu.label}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-[240px]">
                {menu.groups.map((group, gi) => (
                  <Fragment key={group[0]?.id ?? gi}>
                    {gi > 0 && <DropdownMenuSeparator />}
                    {group.map((entry) => (
                      <DropdownMenuItem key={entry.id} onClick={() => handleMenuAction(entry.id)}>
                        <span>{entry.label}</span>
                        {entry.shortcut && (
                          <DropdownMenuShortcut>{entry.shortcut}</DropdownMenuShortcut>
                        )}
                      </DropdownMenuItem>
                    ))}
                  </Fragment>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
        </div>

        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => setIsPaletteOpen(true)}
            className="hidden h-26 w-[220px] items-center gap-6 rounded-md border border-line bg-field px-8 text-caption text-placeholder hover:border-line-strong sm:inline-flex cursor-pointer"
          >
            <Search className="size-12 shrink-0" />
            <span className="flex-1 truncate text-left">Search files & commands…</span>
            <Kbd>⌘P</Kbd>
          </button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Run active file"
            title="Run (Ctrl/Cmd+Enter)"
            onClick={() => onAction("run-active")}
          >
            <Play className="size-13" />
          </Button>
          <Button variant="secondary" size="xs" onClick={() => onAction("save-all")}>
            Save All
          </Button>
        </div>
      </div>

      {/* Body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showExplorer && (
          <aside className="flex h-full w-[240px] shrink-0 flex-col gap-8 border-r border-line bg-field p-10 overflow-hidden">
            <div className="flex items-center justify-between gap-6">
              <span className="text-eyebrow uppercase tracking-[0.06em] text-secondary">
                Explorer
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="New file"
                  title="New File"
                  onClick={() => onAction("new-file")}
                >
                  <FilePlus className="size-13" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Reset workspace"
                  title="Reset Demo Files"
                  onClick={() => onAction("reset-workspace")}
                >
                  <RefreshCw className="size-13" />
                </Button>
              </div>
            </div>

            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-8 size-12 text-placeholder" />
              <Input
                value={treeFilter}
                onChange={(e) => setTreeFilter(e.target.value)}
                placeholder="Filter files…"
                aria-label="Filter files"
                className="h-26 pl-26 pr-22 text-[12px]"
              />
              {treeFilter && (
                <button
                  type="button"
                  aria-label="Clear filter"
                  onClick={() => setTreeFilter("")}
                  className="absolute right-6 flex size-16 items-center justify-center rounded text-secondary hover:text-primary cursor-pointer"
                >
                  <X className="size-11" />
                </button>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {hasVisibleFiles ? (
                <TreeBranch
                  acc={tree}
                  prefix=""
                  depth={0}
                  activeFilePath={activeFilePath}
                  onSelectFile={onSelectFile}
                />
              ) : (
                <p className="px-6 py-8 text-caption text-secondary">No matching files</p>
              )}
            </div>
          </aside>
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</div>
      </div>

      {/* Quick Open / Command Palette */}
      {isPaletteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-[14vh] px-16 backdrop-blur-[2px]"
          onClick={() => setIsPaletteOpen(false)}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search files and commands"
            className="w-full max-w-[480px] overflow-hidden rounded-xl border border-line bg-popover shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-40 items-center gap-8 border-b border-line px-12">
              <Search className="size-14 shrink-0 text-secondary" />
              <input
                ref={paletteInputRef}
                value={paletteQuery}
                onChange={(e) => {
                  setPaletteQuery(e.target.value);
                  setPaletteIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setIsPaletteOpen(false);
                  else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setPaletteIdx((p) => (p + 1) % Math.max(1, paletteEntries.length));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setPaletteIdx(
                      (p) =>
                        (p - 1 + Math.max(1, paletteEntries.length)) %
                        Math.max(1, paletteEntries.length),
                    );
                  } else if (e.key === "Enter" && paletteEntries[paletteIdx]) {
                    selectPalette(paletteEntries[paletteIdx].id);
                  }
                }}
                placeholder="Search files and commands…"
                className="flex-1 bg-transparent text-body text-primary placeholder:text-placeholder outline-none"
              />
              <Kbd>Esc</Kbd>
            </div>
            <div className="max-h-[300px] overflow-y-auto p-6">
              {paletteEntries.length === 0 ? (
                <p className="py-16 text-center text-caption text-secondary">No matches found</p>
              ) : (
                paletteEntries.map((entry, idx) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => selectPalette(entry.id)}
                    onMouseEnter={() => setPaletteIdx(idx)}
                    className={cn(
                      "flex h-30 w-full items-center rounded-md px-10 text-left font-mono text-[12px] cursor-pointer",
                      idx === paletteIdx
                        ? "bg-subtle text-primary font-medium"
                        : "text-secondary hover:bg-subtle/60 hover:text-primary",
                    )}
                  >
                    <span className="truncate">{entry.label}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
