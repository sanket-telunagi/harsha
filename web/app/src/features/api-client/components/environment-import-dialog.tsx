import { FileUp, Loader2, Lock, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { apiClient, type EnvironmentSummary, type EnvironmentVariable } from "../api";
import { type ParsedEnvironment, parseEnvironmentFile } from "../environment-import";

const MAX_FILE_BYTES = 5 * 1024 * 1024;

interface Draft extends ParsedEnvironment {
  include: boolean;
}

export interface EnvironmentImportDialogProps {
  open: boolean;
  onClose: () => void;
  /** Set when an environment is open for editing; enables "merge into" mode. */
  mergeTarget: { name: string; readOnly: boolean } | null;
  onMerge: (variables: EnvironmentVariable[]) => void;
  onCreated: (created: EnvironmentSummary[]) => void;
}

export function EnvironmentImportDialog({
  open,
  onClose,
  mergeTarget,
  onMerge,
  onCreated,
}: EnvironmentImportDialogProps) {
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");
  const [mode, setMode] = useState<"create" | "merge">("create");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setDrafts(null);
    setSource(null);
    setPasted("");
    setMode("create");
    setError(null);
    setBusy(false);
  };
  const close = () => {
    reset();
    onClose();
  };

  const parse = (text: string, name: string) => {
    setError(null);
    try {
      setDrafts(parseEnvironmentFile(text, name).map((env) => ({ ...env, include: true })));
      setSource(name);
    } catch (err) {
      setDrafts(null);
      setError(err instanceof Error ? err.message : "Could not read the file.");
    }
  };

  const readFile = async (file: File) => {
    if (file.size > MAX_FILE_BYTES) {
      setError("Environment files must be 5 MB or smaller.");
      return;
    }
    parse(await file.text(), file.name);
  };

  const patch = (index: number, change: Partial<Draft>) =>
    setDrafts((prev) => prev?.map((d, i) => (i === index ? { ...d, ...change } : d)) ?? prev);

  const toggleSecret = (envIndex: number, key: string) =>
    setDrafts(
      (prev) =>
        prev?.map((d, i) =>
          i === envIndex
            ? {
                ...d,
                variables: d.variables.map((v) =>
                  v.key === key ? { ...v, secret: !v.secret } : v,
                ),
              }
            : d,
        ) ?? prev,
    );

  const selected = drafts?.filter((d) => d.include) ?? [];
  const canMerge = mergeTarget !== null && !mergeTarget.readOnly;

  const submit = async () => {
    if (!selected.length) return;
    if (mode === "merge" && canMerge) {
      onMerge(selected.flatMap((d) => d.variables));
      close();
      return;
    }
    setBusy(true);
    setError(null);
    const created: EnvironmentSummary[] = [];
    try {
      for (const env of selected) {
        const detail = await apiClient.createEnvironment({
          name: env.name.trim() || "Imported environment",
          variables: env.variables,
        });
        created.push(detail.summary);
      }
      onCreated(created);
      close();
    } catch (err) {
      if (created.length) onCreated(created);
      setError(
        `${created.length ? `Imported ${created.length}, then failed: ` : ""}${
          err instanceof Error ? err.message : "Import failed."
        }`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent
        widthClass="max-w-[720px]"
        className="api-client max-h-[min(680px,calc(100vh-64px))] flex flex-col min-h-0"
      >
        <DialogHeader>
          <DialogTitle>Import environments</DialogTitle>
          <DialogDescription>
            Postman environments and globals, Insomnia, Hoppscotch, plain JSON key/value objects and
            .env files. Keys that look like passwords, tokens or API keys are marked secret, which
            encrypts their values per person.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-12 overflow-y-auto overflow-x-hidden scrollbar-minimal pt-12">
          {!drafts ? (
            <Tabs defaultValue="file">
              <TabsList>
                <TabsTrigger value="file">File</TabsTrigger>
                <TabsTrigger value="paste">Paste</TabsTrigger>
              </TabsList>
              <TabsContent value="file" className="pt-12">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    const file = e.dataTransfer.files[0];
                    if (file) void readFile(file);
                  }}
                  className={cn(
                    "flex w-full flex-col items-center justify-center gap-8 rounded-control border border-dashed px-16 py-32 text-center transition-colors",
                    dragging ? "border-line-focus bg-subtle" : "border-line hover:bg-subtle/50",
                  )}
                >
                  <FileUp className="size-24 text-secondary" />
                  <span className="text-body font-medium text-primary">
                    Drop an environment file or click to choose
                  </span>
                  <span className="text-caption text-secondary">
                    .json, .env or .txt · up to 5 MB
                  </span>
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,.env,.txt,application/json,text/plain"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void readFile(file);
                  }}
                />
              </TabsContent>
              <TabsContent value="paste" className="flex flex-col gap-8 pt-12">
                <Textarea
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  placeholder={'{"baseUrl": "https://api.example.com"}\n\nor\n\nAPI_TOKEN=abc123'}
                  className="h-200 font-mono text-caption"
                  spellCheck={false}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="self-end"
                  disabled={!pasted.trim()}
                  onClick={() => parse(pasted, "Pasted environment")}
                >
                  Preview
                </Button>
              </TabsContent>
            </Tabs>
          ) : (
            <>
              <div className="flex items-center justify-between gap-8">
                <span className="truncate text-caption text-secondary">
                  {drafts.length} environment{drafts.length === 1 ? "" : "s"} found in{" "}
                  <span className="font-medium text-primary">{source}</span>
                </span>
                <Button size="xs" variant="ghost" onClick={reset}>
                  Choose another file
                </Button>
              </div>

              {canMerge && (
                <div className="flex gap-8">
                  {(["create", "merge"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={cn(
                        "flex-1 rounded-control border px-12 py-8 text-left text-caption transition-colors",
                        mode === m
                          ? "border-line-focus bg-subtle text-primary"
                          : "border-line text-secondary hover:bg-subtle/50",
                      )}
                    >
                      <span className="block font-semibold text-primary">
                        {m === "create"
                          ? "Create new environments"
                          : `Merge into "${mergeTarget!.name}"`}
                      </span>
                      {m === "create"
                        ? "Each imported environment is saved separately."
                        : "Matching keys are replaced. Review, then click Save."}
                    </button>
                  ))}
                </div>
              )}

              {drafts.map((env, index) => (
                <div key={index} className="overflow-hidden rounded-control border border-line">
                  <div className="flex items-center gap-10 border-b border-line bg-subtle/40 px-12 py-8">
                    <Switch
                      checked={env.include}
                      onCheckedChange={(include) => patch(index, { include })}
                      aria-label={`Import ${env.name}`}
                    />
                    <Input
                      value={env.name}
                      maxLength={80}
                      disabled={mode === "merge"}
                      onChange={(e) => patch(index, { name: e.target.value })}
                      className="h-28 flex-1"
                      aria-label="Environment name"
                    />
                    <Badge variant="info">{env.variables.length} variables</Badge>
                  </div>
                  <div
                    className={cn(
                      "max-h-[200px] overflow-y-auto overflow-x-hidden scrollbar-minimal",
                      !env.include && "opacity-50",
                    )}
                  >
                    <table className="w-full table-fixed text-caption">
                      <tbody>
                        {env.variables.map((v) => (
                          <tr key={v.key} className="border-b border-line last:border-b-0">
                            <td className="w-[38%] truncate px-12 py-6 font-mono text-primary">
                              {v.key}
                            </td>
                            <td className="truncate px-12 py-6 font-mono text-secondary">
                              {v.secret
                                ? "••••••••"
                                : v.value || <span className="italic">empty</span>}
                            </td>
                            <td className="w-40 px-8 py-6 text-center">
                              <button
                                type="button"
                                onClick={() => toggleSecret(index, v.key)}
                                title={
                                  v.secret ? "Secret (click to make public)" : "Mark as secret"
                                }
                                className={cn(
                                  "inline-flex size-22 items-center justify-center rounded-control",
                                  v.secret
                                    ? "text-[#b45309]"
                                    : "text-secondary/40 hover:text-secondary",
                                )}
                              >
                                <Lock className="size-13" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>

        <DialogFooter>
          {error && <span className="mr-auto text-caption text-[#B42318]">{error}</span>}
          <Button variant="outline" size="sm" onClick={close}>
            Cancel
          </Button>
          <Button size="sm" disabled={!selected.length || busy} onClick={() => void submit()}>
            {busy ? <Loader2 className="animate-spin" /> : <Upload />}
            {mode === "merge" && canMerge
              ? "Merge"
              : `Import ${selected.length || ""} environment${selected.length === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
