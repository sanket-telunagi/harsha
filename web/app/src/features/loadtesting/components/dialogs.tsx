import { Braces, FileCode2, FolderPlus, Pencil, Server, Sheet, Trash2, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { UiSdkModal } from "@/components/ui-sdk/dialog";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import { cn } from "@/lib/utils";
import type { FileKind, RunnerView } from "../api";
import { errorMessage } from "./run-status";

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p className="rounded-control border border-[#B42318]/25 bg-[#B42318]/10 px-10 py-8 text-caption text-[#B42318]">
      {message}
    </p>
  );
}

function ModalHeader({
  icon,
  title,
  subtitle,
  onClose,
}: {
  icon: ReactNode;
  title: string;
  subtitle?: string;
  onClose: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-12 border-b border-border/80 bg-card px-16 py-12 shrink-0">
      <div className="flex items-start gap-10 min-w-0">
        <div className="mt-1 flex size-28 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
          {icon}
        </div>
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>
          {subtitle && <p className="mt-2 text-xs text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="flex size-26 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
        aria-label="Close"
      >
        <X className="size-15" />
      </button>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  return (
    <UiSdkModal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={typeof description === "string" ? description : undefined}
      className="!max-w-[440px] !h-auto"
    >
      <ModalHeader
        icon={<Trash2 className="size-14 text-destructive" />}
        title={title}
        onClose={() => onOpenChange(false)}
      />
      <div className="flex flex-col gap-12 p-16 text-xs text-muted-foreground">
        <div>{description}</div>
        <FormError message={error} />
      </div>
      <div className="flex items-center justify-end gap-8 border-t border-border/80 bg-card px-16 py-10">
        <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
              onOpenChange(false);
            } catch (err) {
              setError(errorMessage(err, "That didn't work."));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Working…" : confirmLabel}
        </Button>
      </div>
    </UiSdkModal>
  );
}

const KINDS: Array<{
  kind: FileKind;
  label: string;
  hint: string;
  folder: string;
  ext: string;
  icon: ReactNode;
}> = [
  {
    kind: "scenario",
    label: "Scenario",
    hint: "A runnable k6 test",
    folder: "scenarios",
    ext: ".js",
    icon: <FileCode2 className="size-16" />,
  },
  {
    kind: "module",
    label: "Module",
    hint: "Shared helpers to import",
    folder: "lib",
    ext: ".js",
    icon: <Braces className="size-16" />,
  },
  {
    kind: "data",
    label: "Test data",
    hint: "CSV or JSON for SharedArray",
    folder: "data",
    ext: ".csv",
    icon: <Sheet className="size-16" />,
  },
];

export function kindIcon(kind: FileKind, className = "size-14") {
  if (kind === "module") return <Braces className={cn(className, "text-[#8b5cf6]")} />;
  if (kind === "data") return <Sheet className={cn(className, "text-[#10b981]")} />;
  return <FileCode2 className={cn(className, "text-[#3b82f6]")} />;
}

export function NewFileDialog({
  open,
  onOpenChange,
  initialKind = "scenario",
  initialFolder,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialKind?: FileKind;
  initialFolder?: string;
  onCreate: (kind: FileKind, path: string) => Promise<void>;
}) {
  const [kind, setKind] = useState<FileKind>(initialKind);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const placeholder = (k: FileKind) => {
    const spec = KINDS.find((item) => item.kind === k) ?? KINDS[0];
    const name = k === "scenario" ? "checkout" : k === "module" ? "auth" : "users";
    return `${initialFolder ?? spec?.folder}/${name}${spec?.ext}`;
  };

  useEffect(() => {
    if (!open) return;
    setKind(initialKind);
    setPath(placeholder(initialKind));
    setError(null);
    // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the dialog opens
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onCreate(kind, path.trim());
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, "Couldn't create the file."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <UiSdkModal
      open={open}
      onOpenChange={onOpenChange}
      title="New file"
      description="Folders are created from the path, e.g. lib/auth.js."
      className="!max-w-[480px] !h-auto"
    >
      <form onSubmit={submit} className="flex flex-col">
        <ModalHeader
          icon={<FolderPlus className="size-14" />}
          title="New file"
          subtitle="Folders are created from the path, e.g. lib/auth.js."
          onClose={() => onOpenChange(false)}
        />
        <div className="flex flex-col gap-14 p-16">
          <div className="grid grid-cols-3 gap-8">
            {KINDS.map((item) => (
              <button
                key={item.kind}
                type="button"
                onClick={() => {
                  setKind(item.kind);
                  setPath(placeholder(item.kind));
                }}
                className={cn(
                  "flex flex-col items-start gap-4 rounded-control border p-10 text-left transition-colors cursor-pointer",
                  kind === item.kind
                    ? "border-primary bg-primary/8 ring-1 ring-primary/30"
                    : "border-line hover:bg-subtle",
                )}
              >
                {kindIcon(item.kind, "size-16")}
                <span className="text-label text-primary">{item.label}</span>
                <span className="text-caption text-secondary">{item.hint}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-6">
            <Label htmlFor="loadtest-new-file">Path</Label>
            <Input
              id="loadtest-new-file"
              autoFocus
              value={path}
              onChange={(e) => setPath(e.target.value)}
              className="font-mono"
              spellCheck={false}
            />
          </div>
          <FormError message={error} />
        </div>
        <div className="flex items-center justify-end gap-8 border-t border-border/80 bg-card px-16 py-10">
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={busy || !path.trim()}>
            {busy ? "Creating…" : "Create"}
          </Button>
        </div>
      </form>
    </UiSdkModal>
  );
}

export function RenameDialog({
  open,
  onOpenChange,
  title,
  initialValue,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  initialValue: string;
  onSubmit: (value: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setValue(initialValue);
      setError(null);
    }
  }, [open, initialValue]);

  return (
    <UiSdkModal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      className="!max-w-[420px] !h-auto"
    >
      <form
        className="flex flex-col"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          try {
            await onSubmit(value.trim());
            onOpenChange(false);
          } catch (err) {
            setError(errorMessage(err, "Couldn't rename it."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <ModalHeader
          icon={<Pencil className="size-14" />}
          title={title}
          onClose={() => onOpenChange(false)}
        />
        <div className="flex flex-col gap-12 p-16">
          <Input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="font-mono"
            spellCheck={false}
          />
          <FormError message={error} />
        </div>
        <div className="flex items-center justify-end gap-8 border-t border-border/80 bg-card px-16 py-10">
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={busy || !value.trim()}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </UiSdkModal>
  );
}

export interface ProjectFormValue {
  name: string;
  description: string;
  shared: boolean;
  defaultRunnerId?: string | null;
}

export function ProjectDialog({
  open,
  onOpenChange,
  mode,
  initial,
  canShare,
  runners = [],
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  initial?: ProjectFormValue;
  canShare: boolean;
  runners?: RunnerView[];
  onSubmit: (value: ProjectFormValue) => Promise<void>;
}) {
  const [value, setValue] = useState<ProjectFormValue>({
    name: "",
    description: "",
    shared: false,
    defaultRunnerId: null,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setValue(
        initial ?? { name: "", description: "", shared: false, defaultRunnerId: null },
      );
      setError(null);
    }
  }, [open, initial]);

  const runnerOptions = useMemo(
    () => [
      { value: "none", label: "No default runner" },
      ...runners.map((r) => ({ value: r.id, label: r.name })),
    ],
    [runners],
  );

  return (
    <UiSdkModal
      open={open}
      onOpenChange={onOpenChange}
      title={mode === "create" ? "New load test project" : "Project settings"}
      description={
        mode === "create"
          ? "Projects hold your scenarios, shared modules, test data and environments."
          : "Rename the project, pick a default runner, or share it with your team."
      }
      className="!max-w-[480px] !h-auto"
    >
      <form
        className="flex flex-col"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await onSubmit({ ...value, name: value.name.trim() });
            onOpenChange(false);
          } catch (err) {
            setError(errorMessage(err, "Couldn't save the project."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <ModalHeader
          icon={<Server className="size-14" />}
          title={mode === "create" ? "New load test project" : "Project settings"}
          subtitle={
            mode === "create"
              ? "Projects hold your scenarios, shared modules, test data and environments."
              : "Rename the project, pick a default runner, or share it with your team."
          }
          onClose={() => onOpenChange(false)}
        />
        <div className="flex flex-col gap-14 p-16">
          <div className="flex flex-col gap-6">
            <Label htmlFor="loadtest-project-name">Name</Label>
            <Input
              id="loadtest-project-name"
              autoFocus
              placeholder="Checkout API"
              value={value.name}
              onChange={(e) => setValue({ ...value, name: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-6">
            <Label htmlFor="loadtest-project-description">Description</Label>
            <Textarea
              id="loadtest-project-description"
              rows={3}
              placeholder="What this suite verifies and when to run it"
              value={value.description}
              onChange={(e) => setValue({ ...value, description: e.target.value })}
            />
          </div>
          {mode === "edit" && runners.length > 0 && (
            <div className="flex flex-col gap-6">
              <Label htmlFor="loadtest-default-runner">Default Runner</Label>
              <UiSdkSelect
                value={value.defaultRunnerId ?? "none"}
                items={runnerOptions}
                onValueChange={(val) =>
                  setValue({ ...value, defaultRunnerId: val === "none" ? null : val })
                }
              >
                <UiSdkSelectTrigger id="loadtest-default-runner" className="h-32 text-xs">
                  <UiSdkSelectValue placeholder="No default runner" />
                </UiSdkSelectTrigger>
                <UiSdkSelectContent>
                  {runnerOptions.map((opt) => (
                    <UiSdkSelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </UiSdkSelectItem>
                  ))}
                </UiSdkSelectContent>
              </UiSdkSelect>
            </div>
          )}
          <div className="flex items-center justify-between gap-12 rounded-control border border-line px-12 py-10">
            <div className="flex flex-col gap-2">
              <span className="text-label text-primary">Share with my team</span>
              <span className="text-caption text-secondary">
                {canShare
                  ? "Teammates can open, edit and run it. Secrets stay hidden."
                  : "Join a team to share projects."}
              </span>
            </div>
            <Switch
              checked={value.shared}
              disabled={!canShare}
              onCheckedChange={(shared) => setValue({ ...value, shared })}
              aria-label="Share with my team"
            />
          </div>
          <FormError message={error} />
        </div>
        <div className="flex items-center justify-end gap-8 border-t border-border/80 bg-card px-16 py-10">
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={busy || !value.name.trim()}>
            {busy ? "Saving…" : mode === "create" ? "Create project" : "Save"}
          </Button>
        </div>
      </form>
    </UiSdkModal>
  );
}
