import { useCallback, useEffect, useState } from "react";
import { FormMessage, InlineCode, Notice } from "ui";
import { get, post } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { AdminSelect } from "@/features/admin/components/admin-primitives";
import { apiErrorState } from "../form";

interface BackupStatusResponse {
  databasePath: string;
  dataDirectory: string;
  databaseBytes: number;
  schemaVersion: number;
  keyStorage: string;
  vaultHealthy: boolean;
  counts: Record<string, number>;
}

interface ExportBundleResponse {
  bundleBase64: string;
  filename: string;
  counts: Record<string, number>;
}

interface KeyExportResponse {
  keyBase64: string;
  filename: string;
}

interface ImportReportResponse {
  dryRun: boolean;
  mode: "merge" | "replace";
  conflict: "skip" | "overwrite" | "rename";
  scopes: string[];
  schemaVersion: number;
  createdAt: number;
  counts: Record<string, number>;
  inserted: Record<string, number>;
  updated: Record<string, number>;
  skipped: Record<string, number>;
  filesWritten: number;
  warnings: string[];
}

interface RekeyResponse {
  reencryptedRows: number;
  tablesUpdated: number;
  invalidatedRecoveryCodes: number;
  keyStorage: string;
}

const SCOPE_OPTIONS: { id: string; label: string; hint: string }[] = [
  { id: "rbac", label: "RBAC & Identity", hint: "Users, passwords, TOTP, teams & memberships" },
  { id: "tunnels", label: "SSH Tunnels & Grants", hint: "Tunnels, hops, targets, shares & grants" },
  {
    id: "connections",
    label: "DB Connections",
    hint: "Postgres/Oracle/MySQL/MSSQL/Couchbase & scripts",
  },
  { id: "api_client", label: "API Client", hint: "Collections, requests, environments & secrets" },
  { id: "api_studio", label: "API Studio", hint: "Workspaces & secrets" },
  { id: "tables", label: "Tables & Sequences", hint: "User tables, rows, sequences & datasets" },
  {
    id: "automation",
    label: "Load Tests & Jobs",
    hint: "Runners, projects, schedules & cron jobs",
  },
  {
    id: "extensions",
    label: "Tools, AI & Notebooks",
    hint: "Custom tools, AI creds, notebooks, IDE, templates",
  },
];

function downloadBase64File(
  base64: string,
  filename: string,
  mime = "application/octet-stream",
): void {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const buf = reader.result;
      if (!(buf instanceof ArrayBuffer)) {
        reject(new Error("Could not read file."));
        return;
      }
      const bytes = new Uint8Array(buf);
      const chunks: string[] = [];
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
      }
      resolve(btoa(chunks.join("")));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file."));
    reader.readAsArrayBuffer(file);
  });
}

function sumCounts(counts: Record<string, number>): number {
  return Object.values(counts).reduce((acc, v) => acc + v, 0);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function BackupMigrationTab() {
  const [status, setStatus] = useState<BackupStatusResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Export state
  const [selectedScopes, setSelectedScopes] = useState<Set<string>>(
    () => new Set(SCOPE_OPTIONS.map((s) => s.id)),
  );
  const [includeHistory, setIncludeHistory] = useState(false);
  const [includeFiles, setIncludeFiles] = useState(true);
  const [exportPassphrase, setExportPassphrase] = useState("");
  const [exportAdminPassword, setExportAdminPassword] = useState("");
  const [exporting, setExporting] = useState(false);

  // Import state
  const [bundleName, setBundleName] = useState<string | null>(null);
  const [bundleBase64, setBundleBase64] = useState("");
  const [importPassphrase, setImportPassphrase] = useState("");
  const [importAdminPassword, setImportAdminPassword] = useState("");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [conflictPolicy, setConflictPolicy] = useState<"skip" | "overwrite" | "rename">("skip");
  const [preview, setPreview] = useState<ImportReportResponse | null>(null);
  const [lastImport, setLastImport] = useState<ImportReportResponse | null>(null);
  const [importing, setImporting] = useState(false);

  // Key management state
  const [keyPassphrase, setKeyPassphrase] = useState("");
  const [keyAdminPassword, setKeyAdminPassword] = useState("");
  const [rekeyAdminPassword, setRekeyAdminPassword] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await get<BackupStatusResponse>("/api/admin/backup/status");
      setStatus(res);
    } catch (err) {
      setErrorMsg(apiErrorState(err).formMessage ?? "Could not load backup status.");
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const toggleScope = (id: string) => {
    setSelectedScopes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (selectedScopes.size === 0 && !includeFiles) {
      setErrorMsg("Select at least one data scope to export.");
      return;
    }
    setExporting(true);
    try {
      const scopes = selectedScopes.size === SCOPE_OPTIONS.length ? ["all"] : [...selectedScopes];
      const res = await post<ExportBundleResponse>("/api/admin/backup/export", {
        adminPassword: exportAdminPassword,
        passphrase: exportPassphrase,
        scopes,
        includeHistory,
        includeFiles,
      });
      downloadBase64File(res.bundleBase64, res.filename);
      setExportPassphrase("");
      setExportAdminPassword("");
      toast.success("Encrypted backup exported", {
        description: `Saved ${sumCounts(res.counts)} records to ${res.filename}.`,
      });
    } catch (err) {
      setErrorMsg(apiErrorState(err).formMessage ?? "Export failed.");
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setPreview(null);
    setLastImport(null);
    if (!file) {
      setBundleName(null);
      setBundleBase64("");
      return;
    }
    try {
      const b64 = await readFileAsBase64(file);
      setBundleName(file.name);
      setBundleBase64(b64);
    } catch {
      setErrorMsg("Could not read selected bundle file.");
    }
  };

  const handlePreview = async () => {
    setErrorMsg(null);
    setLastImport(null);
    setImporting(true);
    try {
      const report = await post<ImportReportResponse>("/api/admin/backup/import/preview", {
        passphrase: importPassphrase,
        bundleBase64,
        mode: importMode,
        conflict: conflictPolicy,
      });
      setPreview(report);
    } catch (err) {
      setErrorMsg(apiErrorState(err).formMessage ?? "Could not preview bundle.");
    } finally {
      setImporting(false);
    }
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setImporting(true);
    try {
      const report = await post<ImportReportResponse>("/api/admin/backup/import", {
        adminPassword: importAdminPassword,
        passphrase: importPassphrase,
        bundleBase64,
        mode: importMode,
        conflict: conflictPolicy,
      });
      setLastImport(report);
      setPreview(null);
      setImportPassphrase("");
      setImportAdminPassword("");
      await loadStatus();
      toast.success("Import completed", {
        description: `Inserted ${sumCounts(report.inserted)}, updated ${sumCounts(report.updated)}, skipped ${sumCounts(report.skipped)}.`,
      });
    } catch (err) {
      setErrorMsg(apiErrorState(err).formMessage ?? "Import failed.");
    } finally {
      setImporting(false);
    }
  };

  const handleKeyExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setKeyBusy(true);
    try {
      const res = await post<KeyExportResponse>("/api/admin/backup/key-export", {
        adminPassword: keyAdminPassword,
        passphrase: keyPassphrase,
      });
      downloadBase64File(res.keyBase64, res.filename);
      setKeyPassphrase("");
      setKeyAdminPassword("");
      toast.success("Encrypted master key exported", { description: res.filename });
    } catch (err) {
      setErrorMsg(apiErrorState(err).formMessage ?? "Key export failed.");
    } finally {
      setKeyBusy(false);
    }
  };

  const handleRekey = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setKeyBusy(true);
    try {
      const res = await post<RekeyResponse>("/api/admin/backup/rekey", {
        adminPassword: rekeyAdminPassword,
      });
      setRekeyAdminPassword("");
      await loadStatus();
      toast.success("Master key rotated", {
        description: `Re-encrypted ${res.reencryptedRows} rows across ${res.tablesUpdated} tables.`,
      });
    } catch (err) {
      setErrorMsg(apiErrorState(err).formMessage ?? "Key rotation failed.");
    } finally {
      setKeyBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-20">
      {errorMsg && <FormMessage>{errorMsg}</FormMessage>}

      {/* Status Summary */}
      {status && (
        <div className="flex flex-col gap-12 rounded-lg border border-line bg-field p-14">
          <div className="flex flex-wrap items-center justify-between gap-8">
            <div className="flex items-center gap-8">
              <span
                className={`h-8 w-8 rounded-full ${
                  status.vaultHealthy ? "bg-[#10b981]" : "bg-[#b42318]"
                }`}
              />
              <span className="text-label-strong text-primary">
                Vault {status.vaultHealthy ? "Verified" : "Key Mismatch"}
              </span>
              <span className="text-caption text-secondary tabular-nums">
                · Schema v{status.schemaVersion} · {formatBytes(status.databaseBytes)} · Key:{" "}
                {status.keyStorage}
              </span>
            </div>
            <Button variant="outline" size="sm" onClick={() => void loadStatus()}>
              Refresh
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-4 lg:grid-cols-6">
            {Object.entries(status.counts).map(([table, count]) => (
              <div
                key={table}
                className="flex flex-col rounded-md border border-line bg-subtle/40 px-10 py-6"
              >
                <span className="truncate text-caption text-secondary">
                  {table.replaceAll("_", " ")}
                </span>
                <span className="text-label-strong text-primary tabular-nums">{count}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-16 lg:grid-cols-2">
        {/* Export Bundle */}
        <form
          onSubmit={(e) => void handleExport(e)}
          className="flex flex-col gap-14 rounded-lg border border-line bg-field p-16"
        >
          <div>
            <h3 className="text-label-strong text-primary">Export Encrypted Bundle</h3>
            <p className="mt-2 text-caption text-secondary">
              Decrypts vault rows in memory and packages them into an Argon2id + AES-256-GCM{" "}
              <InlineCode>.testerbundle</InlineCode> for migration or backup.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
            {SCOPE_OPTIONS.map((scope) => (
              <div
                key={scope.id}
                onClick={() => toggleScope(scope.id)}
                className="flex cursor-pointer items-start gap-10 rounded-md border border-line bg-subtle/20 p-10 transition-colors hover:border-line-strong hover:bg-subtle/50"
              >
                <Checkbox
                  checked={selectedScopes.has(scope.id)}
                  onCheckedChange={() => toggleScope(scope.id)}
                  onClick={(e) => e.stopPropagation()}
                  className="mt-2"
                  aria-label={scope.label}
                />
                <div className="flex min-w-0 flex-col">
                  <span className="text-body font-medium text-primary">{scope.label}</span>
                  <span className="text-caption text-secondary">{scope.hint}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-16 text-body">
            <label className="flex cursor-pointer items-center gap-8">
              <Checkbox
                checked={includeFiles}
                onCheckedChange={(checked) => setIncludeFiles(checked === true)}
                aria-label="Include notebooks and IDE/plugin files"
              />
              <span className="text-primary">Include notebooks & IDE/plugin files</span>
            </label>
            <label className="flex cursor-pointer items-center gap-8">
              <Checkbox
                checked={includeHistory}
                onCheckedChange={(checked) => setIncludeHistory(checked === true)}
                aria-label="Include request/job history"
              />
              <span className="text-primary">Include request/job history</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
            <div className="flex flex-col gap-4">
              <label className="text-caption font-medium text-primary" htmlFor="exp-passphrase">
                Bundle passphrase (min 12 chars)
              </label>
              <Input
                id="exp-passphrase"
                type="password"
                required
                minLength={12}
                value={exportPassphrase}
                onChange={(e) => setExportPassphrase(e.target.value)}
                placeholder="Strong backup passphrase"
                className="h-34 px-10"
              />
            </div>
            <div className="flex flex-col gap-4">
              <label className="text-caption font-medium text-primary" htmlFor="exp-admin-pw">
                Confirm admin password
              </label>
              <Input
                id="exp-admin-pw"
                type="password"
                required
                value={exportAdminPassword}
                onChange={(e) => setExportAdminPassword(e.target.value)}
                placeholder="Your account password"
                className="h-34 px-10"
              />
            </div>
          </div>

          <div className="mt-auto flex justify-end pt-4">
            <Button type="submit" disabled={exporting}>
              {exporting ? "Encrypting & exporting…" : "Download .testerbundle"}
            </Button>
          </div>
        </form>

        {/* Import Bundle */}
        <form
          onSubmit={(e) => void handleImport(e)}
          className="flex flex-col gap-14 rounded-lg border border-line bg-field p-16"
        >
          <div>
            <h3 className="text-label-strong text-primary">Import Encrypted Bundle</h3>
            <p className="mt-2 text-caption text-secondary">
              Imports RBAC, SSH tunnels, DB connections, and API collections, automatically
              re-sealing secrets under this instance&apos;s key.
            </p>
          </div>

          <div className="flex flex-col gap-6">
            <label className="text-caption font-medium text-primary" htmlFor="imp-file">
              Bundle file (.testerbundle)
            </label>
            <input
              id="imp-file"
              type="file"
              accept=".testerbundle"
              onChange={(e) => void handleFileChange(e)}
              className="block w-full text-body text-secondary file:mr-10 file:cursor-pointer file:rounded-md file:border file:border-line-strong file:bg-subtle file:px-12 file:py-6 file:text-label file:font-medium file:text-primary file:transition-colors hover:file:bg-line/50"
            />
            {bundleName && (
              <span className="text-caption text-secondary">Selected: {bundleName}</span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
            <div className="flex flex-col gap-4">
              <label className="text-caption font-medium text-primary" htmlFor="imp-mode">
                Import mode
              </label>
              <AdminSelect
                id="imp-mode"
                value={importMode}
                onValueChange={(next) => setImportMode(next as "merge" | "replace")}
                options={[
                  { value: "merge", label: "Merge with existing data" },
                  { value: "replace", label: "Replace matching scopes" },
                ]}
              />
            </div>
            <div className="flex flex-col gap-4">
              <label className="text-caption font-medium text-primary" htmlFor="imp-conflict">
                On conflict (merge)
              </label>
              <AdminSelect
                id="imp-conflict"
                value={conflictPolicy}
                disabled={importMode === "replace"}
                onValueChange={(next) =>
                  setConflictPolicy(next as "skip" | "overwrite" | "rename")
                }
                options={[
                  { value: "skip", label: "Skip existing records" },
                  { value: "overwrite", label: "Overwrite existing records" },
                  { value: "rename", label: "Duplicate & rename" },
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
            <div className="flex flex-col gap-4">
              <label className="text-caption font-medium text-primary" htmlFor="imp-passphrase">
                Bundle passphrase
              </label>
              <Input
                id="imp-passphrase"
                type="password"
                required
                value={importPassphrase}
                onChange={(e) => setImportPassphrase(e.target.value)}
                placeholder="Passphrase used at export"
                className="h-34 px-10"
              />
            </div>
            <div className="flex flex-col gap-4">
              <label className="text-caption font-medium text-primary" htmlFor="imp-admin-pw">
                Confirm admin password
              </label>
              <Input
                id="imp-admin-pw"
                type="password"
                required
                value={importAdminPassword}
                onChange={(e) => setImportAdminPassword(e.target.value)}
                placeholder="Required to apply import"
                className="h-34 px-10"
              />
            </div>
          </div>

          {(preview || lastImport) && (
            <div className="rounded-md border border-line bg-subtle p-10 text-caption text-secondary">
              {(() => {
                const r = preview ?? lastImport!;
                return (
                  <div className="flex flex-col gap-4">
                    <span className="font-semibold text-primary">
                      {r.dryRun ? "Dry-run preview" : "Import applied"} ({r.mode}/{r.conflict}) ·{" "}
                      scopes: {r.scopes.join(", ")}
                    </span>
                    <span className="tabular-nums">
                      Inserted: {sumCounts(r.inserted)} · Updated: {sumCounts(r.updated)} · Skipped:{" "}
                      {sumCounts(r.skipped)} · Files: {r.filesWritten}
                    </span>
                    {r.warnings.map((w, idx) => (
                      <span key={idx} className="text-[#b45309]">
                        Warning: {w}
                      </span>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          <div className="mt-auto flex justify-end gap-8 pt-4">
            <Button
              type="button"
              variant="secondary"
              disabled={importing || !bundleBase64 || !importPassphrase}
              onClick={() => void handlePreview()}
            >
              Preview (Dry Run)
            </Button>
            <Button
              type="submit"
              disabled={importing || !bundleBase64 || !importPassphrase || !importAdminPassword}
            >
              {importing ? "Importing…" : "Apply Import"}
            </Button>
          </div>
        </form>
      </div>

      {/* Key Backup, Rotation & Offline DB Reattach */}
      <div className="grid grid-cols-1 gap-16 lg:grid-cols-2">
        <form
          onSubmit={(e) => void handleKeyExport(e)}
          className="flex flex-col gap-12 rounded-lg border border-line bg-field p-16"
        >
          <div>
            <h3 className="text-label-strong text-primary">Export Master Key (.testerkey)</h3>
            <p className="mt-2 text-caption text-secondary">
              Save an Argon2id-wrapped copy of your 32-byte vault key so an existing{" "}
              <InlineCode>tester.sqlite3</InlineCode> can be reattached on another host or service
              account.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
            <Input
              type="password"
              required
              minLength={12}
              value={keyPassphrase}
              onChange={(e) => setKeyPassphrase(e.target.value)}
              placeholder="Key wrap passphrase (12+ chars)"
              className="h-34 px-10"
            />
            <Input
              type="password"
              required
              value={keyAdminPassword}
              onChange={(e) => setKeyAdminPassword(e.target.value)}
              placeholder="Confirm admin password"
              className="h-34 px-10"
            />
          </div>
          <div className="flex justify-end">
            <Button type="submit" variant="secondary" disabled={keyBusy}>
              Download .testerkey
            </Button>
          </div>
        </form>

        <form
          onSubmit={(e) => void handleRekey(e)}
          className="flex flex-col gap-12 rounded-lg border border-line bg-field p-16"
        >
          <div>
            <h3 className="text-label-strong text-primary">Rotate Master Vault Key (Rekey)</h3>
            <p className="mt-2 text-caption text-secondary">
              Generates a fresh 32-byte master key and atomically re-encrypts all database vaults.
              Existing MFA recovery codes will need to be regenerated.
            </p>
          </div>
          <div className="flex flex-col gap-10 sm:flex-row sm:items-center">
            <Input
              type="password"
              required
              value={rekeyAdminPassword}
              onChange={(e) => setRekeyAdminPassword(e.target.value)}
              placeholder="Confirm admin password"
              className="h-34 flex-1 px-10"
            />
            <Button type="submit" disabled={keyBusy || !rekeyAdminPassword}>
              Rotate Master Key
            </Button>
          </div>
        </form>
      </div>

      <Notice title="Offline / Service-Account DB Reattach (CLI)">
        <div className="flex flex-col gap-4 text-body text-secondary">
          <span>
            To attach an existing <InlineCode>tester.sqlite3</InlineCode> into an isolated user or
            service account (re-keying all encrypted DB connections, tunnels, and RBAC into the new
            account&apos;s key):
          </span>
          <InlineCode>
            tester db attach /path/to/tester.sqlite3 --key-file /path/to/tester-data-key.testerkey
            --force
          </InlineCode>
        </div>
      </Notice>
    </div>
  );
}
