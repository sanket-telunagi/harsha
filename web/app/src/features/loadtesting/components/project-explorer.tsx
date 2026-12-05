import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Search,
  Settings2,
  Trash2,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuGroup,
  UiSdkMenuItem,
  UiSdkMenuLabel,
  UiSdkMenuSeparator,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import { cn } from "@/lib/utils";
import type { FileKind, ProjectFileView, ProjectView } from "../api";
import { kindIcon } from "./dialogs";

interface FolderNode {
  name: string;
  path: string;
  folders: FolderNode[];
  files: ProjectFileView[];
}

function buildTree(files: ProjectFileView[]): FolderNode {
  const root: FolderNode = { name: "", path: "", folders: [], files: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      const path = node.path ? `${node.path}/${part}` : part;
      let next = node.folders.find((f) => f.name === part);
      if (!next) {
        next = { name: part, path, folders: [], files: [] };
        node.folders.push(next);
      }
      node = next;
    }
    node.files.push(file);
  }
  const sort = (node: FolderNode) => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name));
    node.files.sort((a, b) => a.path.localeCompare(b.path));
    node.folders.forEach(sort);
  };
  sort(root);
  return root;
}

export interface ProjectExplorerProps {
  projects: ProjectView[];
  project: ProjectView | null;
  files: ProjectFileView[];
  activeFileId: string | null;
  dirtyIds: Set<string>;
  runningFileId: string | null;
  onSelectProject: (id: string) => void;
  onNewProject: () => void;
  onProjectSettings: () => void;
  onDeleteProject: () => void;
  onOpenFile: (file: ProjectFileView) => void;
  onNewFile: (kind: FileKind, folder?: string) => void;
  onRenameFile: (file: ProjectFileView) => void;
  onDuplicateFile: (file: ProjectFileView) => void;
  onDeleteFile: (file: ProjectFileView) => void;
  onRunFile: (file: ProjectFileView) => void;
}

export function ProjectExplorer(props: ProjectExplorerProps) {
  const { projects, project, files, onSelectProject, onNewProject } = props;
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? files.filter((f) => f.path.toLowerCase().includes(q)) : files;
  }, [files, filter]);
  const tree = useMemo(() => buildTree(visible), [visible]);

  const toggle = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-canvas">
      <div className="border-b border-line px-8 py-6">
        <UiSdkMenu>
          <UiSdkMenuTrigger className="flex w-full min-w-0 items-center gap-6 rounded-control px-6 py-4 text-left hover:bg-subtle">
            <span className="flex size-20 shrink-0 items-center justify-center rounded-mark bg-action text-eyebrow text-on-action">
              {(project?.name ?? "?").slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 truncate text-label text-primary">
              {project?.name ?? "No project"}
            </span>
            {project?.shared && <Users className="size-12 shrink-0 text-secondary" />}
            <ChevronDown className="size-12 shrink-0 text-secondary" />
          </UiSdkMenuTrigger>
          <UiSdkMenuContent align="start" className="w-240">
            <UiSdkMenuGroup>
              <UiSdkMenuLabel>Projects</UiSdkMenuLabel>
              <div className="max-h-240 overflow-y-auto">
                {projects.map((p) => (
                  <UiSdkMenuItem
                    key={p.id}
                    onSelect={() => onSelectProject(p.id)}
                    className="gap-8"
                  >
                    <span className="flex size-14 shrink-0 items-center justify-center">
                      {p.id === project?.id && <Check className="size-12" />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {p.shared && <Users className="size-12 shrink-0 text-secondary" />}
                  </UiSdkMenuItem>
                ))}
              </div>
            </UiSdkMenuGroup>
            <UiSdkMenuSeparator />
            <UiSdkMenuItem onSelect={onNewProject} className="gap-8">
              <Plus className="size-14 shrink-0" /> New project
            </UiSdkMenuItem>
            {project && (
              <UiSdkMenuItem onSelect={props.onProjectSettings} className="gap-8">
                <Settings2 className="size-14 shrink-0" /> Project settings
              </UiSdkMenuItem>
            )}
            {project?.canManage && (
              <UiSdkMenuItem
                destructive
                onSelect={props.onDeleteProject}
                className="gap-8"
              >
                <Trash2 className="size-14 shrink-0" /> Delete project
              </UiSdkMenuItem>
            )}
          </UiSdkMenuContent>
        </UiSdkMenu>
      </div>

      <div className="flex items-center justify-between px-12 pb-4 pt-10">
        <span className="text-eyebrow uppercase tracking-wider text-secondary">Files</span>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            title="New scenario"
            aria-label="New scenario"
            disabled={!project}
            onClick={() => props.onNewFile("scenario")}
          >
            <FilePlus2 className="size-14" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title="New module or data file"
            aria-label="New module or data file"
            disabled={!project}
            onClick={() => props.onNewFile("module")}
          >
            <FolderPlus className="size-14" />
          </Button>
        </div>
      </div>

      {files.length > 6 && (
        <div className="relative px-8 pb-6">
          <Search className="pointer-events-none absolute left-16 top-1/2 size-12 -translate-y-1/2 text-placeholder" />
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter files"
            className="h-26 pl-24 text-caption"
          />
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-12" role="tree">
        {!project ? (
          <div className="flex flex-col items-start gap-8 px-8 py-16 text-caption text-secondary">
            Create a project to start writing k6 scenarios.
            <Button size="sm" onClick={onNewProject}>
              <Plus className="size-14" /> New project
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <p className="px-8 py-12 text-caption text-secondary">
            {filter ? "No files match." : "No files yet."}
          </p>
        ) : (
          <TreeLevel node={tree} depth={0} collapsed={collapsed} onToggle={toggle} {...props} />
        )}
      </div>
    </div>
  );
}

function TreeLevel({
  node,
  depth,
  collapsed,
  onToggle,
  ...props
}: ProjectExplorerProps & {
  node: FolderNode;
  depth: number;
  collapsed: Set<string>;
  onToggle: (path: string) => void;
}) {
  return (
    <>
      {node.folders.map((folder) => {
        const open = !collapsed.has(folder.path);
        return (
          <div key={folder.path} role="group">
            <div
              className="group flex h-26 items-center gap-4 rounded-control pr-4 text-label text-primary hover:bg-subtle"
              style={{ paddingLeft: 6 + depth * 12 }}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-4 text-left cursor-pointer"
                onClick={() => onToggle(folder.path)}
                aria-expanded={open}
              >
                {open ? (
                  <ChevronDown className="size-12 shrink-0 text-secondary" />
                ) : (
                  <ChevronRight className="size-12 shrink-0 text-secondary" />
                )}
                {open ? (
                  <FolderOpen className="size-14 shrink-0 text-secondary" />
                ) : (
                  <Folder className="size-14 shrink-0 text-secondary" />
                )}
                <span className="truncate">{folder.name}</span>
              </button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                title={`New file in ${folder.path}`}
                aria-label={`New file in ${folder.path}`}
                onClick={() => props.onNewFile(guessKind(folder.path), folder.path)}
              >
                <Plus className="size-12" />
              </Button>
            </div>
            {open && (
              <TreeLevel
                node={folder}
                depth={depth + 1}
                collapsed={collapsed}
                onToggle={onToggle}
                {...props}
              />
            )}
          </div>
        );
      })}
      {node.files.map((file) => (
        <FileRow key={file.id} file={file} depth={depth} {...props} />
      ))}
    </>
  );
}

function guessKind(folder: string): FileKind {
  const top = folder.split("/")[0] ?? "";
  if (/^(data|fixtures|testdata)$/i.test(top)) return "data";
  if (/^(lib|modules|helpers|utils|shared)$/i.test(top)) return "module";
  return "scenario";
}

function FileRow({
  file,
  depth,
  activeFileId,
  dirtyIds,
  runningFileId,
  onOpenFile,
  onRenameFile,
  onDuplicateFile,
  onDeleteFile,
  onRunFile,
}: ProjectExplorerProps & { file: ProjectFileView; depth: number }) {
  const name = file.path.split("/").pop() ?? file.path;
  const active = file.id === activeFileId;
  return (
    <div
      role="treeitem"
      aria-selected={active}
      className={cn(
        "group flex h-26 items-center gap-6 rounded-control pr-4 text-label",
        active ? "bg-subtle text-primary" : "text-primary hover:bg-subtle",
      )}
      style={{ paddingLeft: 22 + depth * 12 }}
    >
      <button
        type="button"
        onClick={() => onOpenFile(file)}
        className="flex min-w-0 flex-1 items-center gap-6 text-left cursor-pointer"
        title={file.path}
      >
        {kindIcon(file.kind)}
        <span className={cn("truncate", active && "font-medium")}>{name}</span>
        {runningFileId === file.id && (
          <span
            className="loadtest-pulse size-6 shrink-0 rounded-full bg-[#16a34a]"
            title="Running"
          />
        )}
        {dirtyIds.has(file.id) && (
          <span className="size-6 shrink-0 rounded-full bg-secondary" title="Unsaved changes" />
        )}
      </button>
      {file.kind === "scenario" && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          title={`Run ${name}`}
          aria-label={`Run ${name}`}
          onClick={() => onRunFile(file)}
        >
          <Play className="size-12" />
        </Button>
      )}
      <UiSdkMenu>
        <UiSdkMenuTrigger
          className="flex size-24 items-center justify-center rounded-control text-secondary opacity-0 hover:bg-line/40 hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 data-[open]:opacity-100"
          aria-label={`Actions for ${name}`}
        >
          <MoreHorizontal className="size-14" />
        </UiSdkMenuTrigger>
        <UiSdkMenuContent align="end" className="w-160">
          <UiSdkMenuItem onSelect={() => onRenameFile(file)} className="gap-8">
            <Pencil className="size-14 shrink-0" /> Rename or move
          </UiSdkMenuItem>
          <UiSdkMenuItem onSelect={() => onDuplicateFile(file)} className="gap-8">
            <Copy className="size-14 shrink-0" /> Duplicate
          </UiSdkMenuItem>
          <UiSdkMenuSeparator />
          <UiSdkMenuItem destructive onSelect={() => onDeleteFile(file)} className="gap-8">
            <Trash2 className="size-14 shrink-0" /> Delete
          </UiSdkMenuItem>
        </UiSdkMenuContent>
      </UiSdkMenu>
    </div>
  );
}
