import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  FileCode2,
  FileJson,
  FileText,
  FileUp,
  FolderOpen,
  GitBranch,
  Globe,
  HardDrive,
  Layers,
  Loader2,
  Terminal,
  Upload,
  UploadCloud,
  Users,
  X,
} from "lucide-react";
import { useCallback, useRef, useState } from "react";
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
import { Input, Label, Textarea } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { apiClient, type CollectionSummary } from "../api";

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

import { type ImportResult, type ImportSourceType, parseImportPayload } from "../import-service";

export interface ImportCollectionsDialogProps {
  open: boolean;
  onClose: () => void;
  onImportComplete: (createdCollections: CollectionSummary[]) => void;
  existingCollections?: CollectionSummary[];
}

type MenuChoice =
  | "hoppscotch"
  | "workspace"
  | "openapi"
  | "postman"
  | "insomnia"
  | "gist"
  | "har"
  | "curl"
  | "export"
  | "create_gist";

export function ImportCollectionsDialog({
  open,
  onClose,
  onImportComplete,
  existingCollections = [],
}: ImportCollectionsDialogProps) {
  const [selectedType, setSelectedType] = useState<MenuChoice | null>(null);

  // Secondary dialog view states
  const [inputText, setInputText] = useState("");
  const [gistUrl, setGistUrl] = useState("");
  const [githubToken, setGithubToken] = useState("");
  const [selectedWorkspaceColId, setSelectedWorkspaceColId] = useState("");
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    step: string;
    percent: number;
    details?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [selectedFileSize, setSelectedFileSize] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const resetState = () => {
    setSelectedType(null);
    setInputText("");
    setGistUrl("");
    setGithubToken("");
    setSelectedWorkspaceColId("");
    setError(null);
    setSuccessMsg(null);
    setImporting(false);
    setImportProgress(null);
    setDragActive(false);
    setSelectedFileName(null);
    setSelectedFileSize(null);
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const executeImport = async (result: ImportResult) => {
    setImporting(true);
    setError(null);
    setImportProgress({ step: "Preparing items...", percent: 10 });
    const created: CollectionSummary[] = [];
    const envFailures: string[] = [];
    let envCount = 0;

    try {
      // 1. Create Environments if present in the import
      if (result.environments && result.environments.length > 0) {
        setImportProgress({
          step: `Importing ${result.environments.length} environment(s)...`,
          percent: 25,
        });
        for (const env of result.environments) {
          try {
            await apiClient.createEnvironment({
              name: env.name,
              variables: env.variables.map((v) => ({
                key: v.key,
                value: v.value,
                enabled: v.enabled,
                secret: Boolean(v.secret),
              })),
            });
            envCount += 1;
          } catch (err) {
            // Collections still import; the failure is reported below.
            envFailures.push(`${env.name}: ${err instanceof Error ? err.message : "failed"}`);
          }
        }
      }

      // 2. Create Collections and their Requests
      const totalCollections = result.collections.length;
      for (let cIdx = 0; cIdx < totalCollections; cIdx++) {
        const col = result.collections[cIdx]!;
        const basePercent = 30 + Math.floor((cIdx / totalCollections) * 60);

        setImportProgress({
          step: `Creating collection "${col.name}" (${cIdx + 1}/${totalCollections})...`,
          percent: basePercent,
        });

        const detail = await apiClient.createCollection({
          name: col.name,
          description: col.description,
          content: col.content,
        });

        created.push(detail.summary);

        const totalReqs = col.requests.length;
        // Upload requests in chunks of 5 for optimal speed and concurrency without payload blowout
        const CHUNK_SIZE = 5;
        for (let i = 0; i < totalReqs; i += CHUNK_SIZE) {
          const chunk = col.requests.slice(i, i + CHUNK_SIZE);
          const reqPercent =
            basePercent + Math.floor(((i + chunk.length) / Math.max(totalReqs, 1)) * 30);
          setImportProgress({
            step: `Importing requests (${Math.min(i + chunk.length, totalReqs)}/${totalReqs}) for "${col.name}"...`,
            percent: Math.min(reqPercent, 95),
            details: chunk.map((r) => r.name).join(", "),
          });

          await Promise.all(
            chunk.map((req, offset) =>
              apiClient.createRequest(detail.summary.id, {
                name: req.name,
                method: req.method,
                url: req.url,
                folder: req.folder,
                data: req.data,
                sort_order: i + offset,
              }),
            ),
          );
        }
      }

      setImportProgress({ step: "Import complete!", percent: 100 });
      const parts = [
        created.length ? `${created.length} collection(s)` : "",
        envCount ? `${envCount} environment(s)` : "",
      ].filter(Boolean);
      setSuccessMsg(`Successfully imported ${parts.join(" and ") || "nothing"}.`);
      if (envFailures.length) {
        setError(`Some environments could not be imported: ${envFailures.join("; ")}`);
        onImportComplete(created);
        return;
      }
      setTimeout(() => {
        onImportComplete(created);
        handleClose();
      }, 700);
    } catch (err: any) {
      setError(err?.message || "Failed to save imported collections.");
    } finally {
      setImporting(false);
    }
  };

  const processFile = (file: File, format: ImportSourceType) => {
    if (file.size > MAX_IMPORT_BYTES) {
      setError(`The file is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB.`);
      return;
    }
    setSelectedFileName(file.name);
    setSelectedFileSize(`${(file.size / 1024).toFixed(1)} KB`);
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const content = String(evt.target?.result || "");
        const parsed = parseImportPayload(content, format);
        await executeImport(parsed);
      } catch (err: any) {
        setError(`Import error: ${err?.message || "Invalid file content"}`);
      }
    };
    reader.readAsText(file);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, format: ImportSourceType) => {
    const file = e.target.files?.[0];
    if (!file) return;
    processFile(file, format);
    e.target.value = "";
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>, format: ImportSourceType) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processFile(file, format);
    }
  };

  const handleDirectImport = async (format: ImportSourceType) => {
    if (!inputText.trim()) {
      setError("Please provide content to import.");
      return;
    }
    try {
      const parsed = parseImportPayload(inputText, format);
      await executeImport(parsed);
    } catch (err: any) {
      setError(`Parse error: ${err?.message || "Could not parse payload"}`);
    }
  };

  const handleGistImport = async () => {
    if (!gistUrl.trim()) {
      setError("Please enter a valid GitHub Gist URL or Gist ID.");
      return;
    }
    setImporting(true);
    setError(null);
    setImportProgress({ step: "Fetching Gist from GitHub...", percent: 20 });
    try {
      const parts = gistUrl.trim().split("/").filter(Boolean);
      const gistId = parts[parts.length - 1]!;

      const res = await fetch(`https://api.github.com/gists/${gistId}`);
      if (!res.ok) throw new Error(`GitHub Gist request failed (${res.status})`);
      const gistData = await res.json();
      const files: any = gistData.files || {};
      const firstFileName = Object.keys(files)[0];
      if (!firstFileName || !files[firstFileName]) {
        throw new Error("No files found in this Gist.");
      }
      const rawContent = files[firstFileName].content;
      const parsed = parseImportPayload(rawContent, "auto");
      await executeImport(parsed);
    } catch (err: any) {
      setError(`Gist error: ${err?.message || "Failed to fetch gist"}`);
      setImporting(false);
      setImportProgress(null);
    }
  };

  const handleExportCollections = () => {
    const exportData = {
      _type: "hoppscotch_export",
      v: 1,
      exportedAt: new Date().toISOString(),
      collections: existingCollections,
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tester-collections-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    handleClose();
  };

  const handleCreateSecretGist = async () => {
    if (!githubToken.trim()) {
      setError("Please provide a GitHub Personal Access Token with gist scope.");
      return;
    }
    setImporting(true);
    setError(null);
    setImportProgress({ step: "Creating secret Gist on GitHub...", percent: 40 });
    try {
      const exportData = {
        _type: "hoppscotch_export",
        v: 1,
        exportedAt: new Date().toISOString(),
        collections: existingCollections,
      };

      const res = await fetch("https://api.github.com/gists", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${githubToken.trim()}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          description: "API Collections Export Backup",
          public: false,
          files: {
            "collections.json": {
              content: JSON.stringify(exportData, null, 2),
            },
          },
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.message || `GitHub error ${res.status}`);
      }

      const created = await res.json();
      setImportProgress({ step: "Gist created!", percent: 100 });
      setSuccessMsg(`Secret Gist created! URL: ${created.html_url}`);
      setTimeout(() => {
        window.open(created.html_url, "_blank");
        handleClose();
      }, 1000);
    } catch (err: any) {
      setError(err?.message || "Failed to create Gist.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="max-w-440 p-0 overflow-hidden border border-line bg-canvas shadow-2xl rounded-2xl animate-in fade-in-50 zoom-in-95 duration-150">
        {/* Main List Menu (matching screenshot) */}
        {!selectedType ? (
          <div className="flex flex-col">
            <div className="flex items-center justify-between border-b border-line px-20 py-16">
              <DialogTitle className="text-base font-bold text-primary tracking-tight">
                Collections
              </DialogTitle>
            </div>

            <div className="flex flex-col py-6">
              {/* Hoppscotch */}
              <MenuItem
                icon={<FolderOpen className="size-16 text-secondary" />}
                title="Import from Hoppscotch"
                onClick={() => setSelectedType("hoppscotch")}
              />

              {/* Another Workspace */}
              <MenuItem
                icon={<Users className="size-16 text-secondary" />}
                title="Import from Another Workspace"
                onClick={() => setSelectedType("workspace")}
              />

              {/* OpenAPI */}
              <MenuItem
                icon={<FileCode2 className="size-16 text-secondary" />}
                title="Import from OpenAPI"
                onClick={() => setSelectedType("openapi")}
              />

              {/* Postman */}
              <MenuItem
                icon={
                  <div className="flex size-18 items-center justify-center rounded-full bg-secondary/20 text-secondary">
                    <span className="font-mono text-caption font-bold">P</span>
                  </div>
                }
                title="Import from Postman"
                onClick={() => setSelectedType("postman")}
              />

              {/* Insomnia */}
              <MenuItem
                icon={
                  <div className="flex size-18 items-center justify-center rounded-full bg-purple-500/15 text-purple-600 dark:text-purple-400">
                    <span className="font-mono text-caption font-bold">I</span>
                  </div>
                }
                title="Import from Insomnia"
                onClick={() => setSelectedType("insomnia")}
              />

              {/* Gist */}
              <MenuItem
                icon={<GitBranch className="size-16 text-secondary" />}
                title="Import from Gist"
                onClick={() => setSelectedType("gist")}
              />

              {/* HAR */}
              <MenuItem
                icon={<FileText className="size-16 text-secondary" />}
                title="Import from HAR"
                onClick={() => setSelectedType("har")}
              />

              {/* cURL Raw Command */}
              <MenuItem
                icon={<Terminal className="size-16 text-secondary" />}
                title="Import from cURL Command"
                onClick={() => setSelectedType("curl")}
              />

              <div className="my-6 border-t border-line/70" />

              {/* Export collections */}
              <MenuItem
                icon={<FileUp className="size-16 text-secondary" />}
                title="Export collections"
                onClick={handleExportCollections}
              />

              {/* Create secret Gist */}
              <MenuItem
                icon={<GitBranch className="size-16 text-secondary" />}
                title="Create secret Gist"
                onClick={() => setSelectedType("create_gist")}
              />
            </div>
          </div>
        ) : (
          /* Secondary Detail View */
          <div className="flex flex-col animate-in fade-in-50 slide-in-from-right-4 duration-200">
            <div className="flex items-center justify-between border-b border-line px-18 py-14 bg-subtle/30">
              <div className="flex items-center gap-8">
                <button
                  type="button"
                  onClick={() => setSelectedType(null)}
                  className="text-caption text-secondary hover:text-primary font-medium flex items-center gap-4 transition-colors group cursor-pointer"
                >
                  <ArrowLeft className="size-13 transition-transform group-hover:-translate-x-2" />{" "}
                  Back
                </button>
                <span className="text-secondary/50">/</span>
                <span className="text-body font-semibold text-primary capitalize">
                  {selectedType === "curl"
                    ? "Import cURL"
                    : selectedType === "create_gist"
                      ? "Create Secret Gist"
                      : `Import ${selectedType}`}
                </span>
              </div>
            </div>

            <div className="p-18 flex flex-col gap-12">
              {/* Progress and Animated Loading Bar */}
              {importing && (
                <div className="flex flex-col gap-8 rounded-xl border border-primary/20 bg-primary/5 p-14 animate-in fade-in duration-200">
                  <div className="flex items-center justify-between text-caption font-medium text-primary">
                    <span className="flex items-center gap-6">
                      <Loader2 className="size-13 animate-spin text-primary" />
                      {importProgress?.step || "Processing..."}
                    </span>
                    <span className="font-mono text-caption text-primary tabular-nums">
                      {importProgress?.percent ?? 0}%
                    </span>
                  </div>
                  <div className="h-4 w-full overflow-hidden rounded-full bg-primary/15">
                    <div
                      className="h-full bg-primary transition-all duration-300 ease-out"
                      style={{ width: `${importProgress?.percent ?? 15}%` }}
                    />
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-[#B42318]/30 bg-[#B42318]/10 p-12 text-caption text-[#B42318] flex items-start gap-8 animate-in fade-in duration-200">
                  <span className="font-semibold text-caption leading-none mt-1">✕</span>
                  <span className="flex-1 leading-normal">{error}</span>
                </div>
              )}

              {successMsg && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-12 text-caption text-emerald-600 dark:text-emerald-400 flex items-center gap-8 animate-in fade-in duration-200">
                  <CheckCircle2 className="size-14 shrink-0 text-emerald-500" />
                  <span className="font-medium leading-normal">{successMsg}</span>
                </div>
              )}

              {/* Gist specific input */}
              {selectedType === "gist" ? (
                <div className="flex flex-col gap-10">
                  <Label className="text-caption font-medium">Gist URL or Gist ID</Label>
                  <Input
                    placeholder="https://gist.github.com/username/xxxx or ID"
                    value={gistUrl}
                    onChange={(e) => setGistUrl(e.target.value)}
                    disabled={importing}
                    className="h-34 text-caption"
                  />
                  <Button
                    onClick={handleGistImport}
                    disabled={importing || !gistUrl.trim()}
                    className="mt-4 gap-6 h-34 shadow-xs"
                  >
                    {importing ? (
                      <Loader2 className="size-14 animate-spin" />
                    ) : (
                      <GitBranch className="size-14" />
                    )}
                    Fetch and Import Gist
                  </Button>
                </div>
              ) : selectedType === "create_gist" ? (
                <div className="flex flex-col gap-10">
                  <Label className="text-caption font-medium">GitHub Personal Access Token</Label>
                  <Input
                    type="password"
                    placeholder="ghp_xxxxxxxxxxxx"
                    value={githubToken}
                    onChange={(e) => setGithubToken(e.target.value)}
                    disabled={importing}
                    className="h-34 text-caption"
                  />
                  <p className="text-caption text-secondary">
                    Requires a token with <code className="font-mono">gist</code> scope to back up
                    your collections securely.
                  </p>
                  <Button
                    onClick={handleCreateSecretGist}
                    disabled={importing || !githubToken.trim()}
                    className="mt-4 gap-6 h-34 shadow-xs"
                  >
                    {importing ? (
                      <Loader2 className="size-14 animate-spin" />
                    ) : (
                      <GitBranch className="size-14" />
                    )}
                    Export to Secret Gist
                  </Button>
                </div>
              ) : selectedType === "workspace" ? (
                <div className="flex flex-col gap-10">
                  <Label className="text-caption font-medium">
                    Select Collection from Workspace
                  </Label>
                  {existingCollections.length === 0 ? (
                    <p className="text-caption text-secondary">
                      No other collections available in this workspace.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-6 max-h-200 overflow-y-auto">
                      {existingCollections.map((c) => (
                        <div
                          key={c.id}
                          onClick={() => setSelectedWorkspaceColId(c.id)}
                          className={cn(
                            "flex items-center justify-between p-10 rounded-lg border cursor-pointer transition-all text-caption",
                            selectedWorkspaceColId === c.id
                              ? "border-primary bg-primary/5 text-primary font-medium shadow-xs"
                              : "border-line hover:bg-subtle text-primary",
                          )}
                        >
                          <span className="truncate">{c.name}</span>
                          <Badge variant="secondary" className="text-caption">
                            {c.request_count} requests
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                  <Button
                    onClick={async () => {
                      if (!selectedWorkspaceColId) return;
                      setImporting(true);
                      setImportProgress({ step: "Duplicating collection...", percent: 30 });
                      try {
                        const detail = await apiClient.getCollection(selectedWorkspaceColId);
                        const dup = await apiClient.createCollection({
                          name: `${detail.summary.name} (Copy)`,
                          description: detail.summary.description,
                          content: detail.content,
                        });
                        const total = detail.requests.length;
                        for (let i = 0; i < total; i++) {
                          const r = await apiClient.getRequest(detail.requests[i]!.id);
                          setImportProgress({
                            step: `Copying request (${i + 1}/${total})...`,
                            percent: 30 + Math.floor(((i + 1) / total) * 65),
                          });
                          await apiClient.createRequest(dup.summary.id, {
                            name: r.summary.name,
                            method: r.summary.method,
                            url: r.summary.url,
                            folder: r.summary.folder,
                            data: r.data,
                            sort_order: i,
                          });
                        }
                        setSuccessMsg("Collection duplicated successfully!");
                        setTimeout(() => {
                          onImportComplete([dup.summary]);
                          handleClose();
                        }, 600);
                      } catch (err: any) {
                        setError(err?.message || "Failed to copy workspace collection.");
                      } finally {
                        setImporting(false);
                      }
                    }}
                    disabled={importing || !selectedWorkspaceColId}
                    className="mt-4 gap-6 h-34 shadow-xs"
                  >
                    {importing ? (
                      <Loader2 className="size-14 animate-spin" />
                    ) : (
                      <Copy className="size-14" />
                    )}
                    Duplicate Selected Collection
                  </Button>
                </div>
              ) : (
                /* File Upload & Raw Text Paste Tabs */
                <Tabs defaultValue="file" className="w-full">
                  <TabsList className="grid w-full grid-cols-2 mb-12 h-32 p-2">
                    <TabsTrigger value="file" className="text-caption">
                      Upload File
                    </TabsTrigger>
                    <TabsTrigger value="paste" className="text-caption">
                      Paste Raw Content
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="file" className="mt-0">
                    <input
                      type="file"
                      ref={fileInputRef}
                      className="hidden"
                      accept={
                        selectedType === "openapi"
                          ? ".json,.yaml,.yml"
                          : selectedType === "har"
                            ? ".har,.json"
                            : ".json,.txt"
                      }
                      onChange={(e) => handleFileUpload(e, selectedType as ImportSourceType)}
                    />

                    <div
                      onClick={() => !importing && fileInputRef.current?.click()}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(e) => handleDrop(e, selectedType as ImportSourceType)}
                      className={cn(
                        "group relative flex flex-col items-center justify-center border-2 border-dashed rounded-xl p-28 cursor-pointer transition-all duration-200",
                        dragActive
                          ? "border-primary bg-primary/10 scale-[1.01]"
                          : "border-line/80 hover:border-primary/50 hover:bg-subtle/50",
                        importing && "pointer-events-none opacity-60",
                      )}
                    >
                      <div className="flex size-44 items-center justify-center rounded-full bg-subtle border border-line mb-10 transition-transform group-hover:scale-110">
                        <UploadCloud className="size-20 text-primary" />
                      </div>
                      <span className="text-body font-semibold text-primary text-center">
                        {selectedFileName || `Click or drag & drop ${selectedType} file`}
                      </span>
                      <span className="text-caption text-secondary mt-4 text-center">
                        {selectedFileSize ? (
                          <span className="font-mono text-primary font-medium">
                            {selectedFileSize}
                          </span>
                        ) : selectedType === "openapi" ? (
                          "Supports OpenAPI v3.x or Swagger 2.0 (JSON/YAML)"
                        ) : selectedType === "har" ? (
                          "Supports HTTP Archive exports (.har, .json)"
                        ) : (
                          "Supports exported JSON files with multi-megabyte payloads"
                        )}
                      </span>
                    </div>
                  </TabsContent>

                  <TabsContent value="paste" className="mt-0 flex flex-col gap-10">
                    <Textarea
                      placeholder={
                        selectedType === "curl"
                          ? "curl -X POST https://api.example.com -H 'Content-Type: application/json' ..."
                          : "Paste JSON or YAML payload here..."
                      }
                      rows={8}
                      className="font-mono text-caption focus-visible:ring-1"
                      value={inputText}
                      onChange={(e) => setInputText(e.target.value)}
                      disabled={importing}
                    />
                    <Button
                      onClick={() => handleDirectImport(selectedType as ImportSourceType)}
                      disabled={importing || !inputText.trim()}
                      className="gap-6 h-34 shadow-xs"
                    >
                      {importing ? (
                        <Loader2 className="size-14 animate-spin" />
                      ) : (
                        <FileUp className="size-14" />
                      )}
                      Parse and Import
                    </Button>
                  </TabsContent>
                </Tabs>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MenuItem({
  icon,
  title,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-14 px-20 py-10 text-left text-body text-primary hover:bg-subtle transition-colors cursor-pointer group"
    >
      <div className="flex size-20 shrink-0 items-center justify-center transition-transform group-hover:scale-110">
        {icon}
      </div>
      <span className="truncate font-medium">{title}</span>
    </button>
  );
}
