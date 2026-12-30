import {
  AlertTriangle,
  Database,
  HardDrive,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { del, get, post, put } from "@/api/client";
import { formatBytes } from "@/lib/format";
import type { PrivateWorkbookDatabase, StorageQuotaInfo } from "./api";

export interface UserStorageDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  storageQuota?: StorageQuotaInfo | null;
  databases: PrivateWorkbookDatabase[];
  onRefresh: () => Promise<unknown>;
  onDeleteDatabase?: (databaseId: string) => Promise<void>;
}

export function UserStorageDialog({
  isOpen,
  onOpenChange,
  storageQuota,
  databases,
  onRefresh,
  onDeleteDatabase,
}: UserStorageDialogProps) {
  const [vacuumingId, setVacuumingId] = useState<string | null>(null);
  const [vacuumSuccess, setVacuumSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adminQuotaInput, setAdminQuotaInput] = useState<string>("");
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [savingAdminQuota, setSavingAdminQuota] = useState(false);
  const [adminSaveSuccess, setAdminSaveSuccess] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setVacuumSuccess(null);
      setError(null);
      return;
    }
    // Check if current user is admin to enable quota control
    get<{ settings?: { maxUserDatabaseSizeMb?: number | null } }>("/api/admin/settings")
      .then((res) => {
        setIsAdmin(true);
        if (res.settings?.maxUserDatabaseSizeMb) {
          setAdminQuotaInput(String(res.settings.maxUserDatabaseSizeMb));
        } else {
          setAdminQuotaInput("");
        }
      })
      .catch(() => {
        setIsAdmin(false);
      });
  }, [isOpen]);

  const handleVacuum = useCallback(
    async (db: PrivateWorkbookDatabase) => {
      setVacuumingId(db.id);
      setError(null);
      setVacuumSuccess(null);
      try {
        await post(`/api/workbook/databases/${db.id}/query`, {
          sql: "VACUUM;",
        });
        await onRefresh();
        setVacuumSuccess(`Database "${db.name}" compacted successfully!`);
        setTimeout(() => setVacuumSuccess(null), 3000);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Failed to compact database.");
      } finally {
        setVacuumingId(null);
      }
    },
    [onRefresh],
  );

  const handleSaveAdminQuota = useCallback(async () => {
    setSavingAdminQuota(true);
    setError(null);
    setAdminSaveSuccess(false);
    try {
      const parsedVal = adminQuotaInput.trim() ? parseInt(adminQuotaInput.trim(), 10) : null;
      await put("/api/admin/settings", {
        maxUserDatabaseSizeMb: parsedVal && !isNaN(parsedVal) && parsedVal > 0 ? parsedVal : null,
      });
      await onRefresh();
      setAdminSaveSuccess(true);
      setTimeout(() => setAdminSaveSuccess(false), 3000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update storage quota.");
    } finally {
      setSavingAdminQuota(false);
    }
  }, [adminQuotaInput, onRefresh]);

  const quotaMb = storageQuota?.quotaMb ?? null;
  const quotaBytes = quotaMb ? quotaMb * 1024 * 1024 : null;
  const usedBytes = storageQuota?.usedBytes ?? (storageQuota?.usedMb ?? 0) * 1024 * 1024;
  const percent = quotaBytes ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : 0;
  const isExceeded = quotaBytes !== null && usedBytes >= quotaBytes;
  const isWarning = quotaBytes !== null && usedBytes >= quotaBytes * 0.8;

  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 dark:bg-black/75 p-16 sm:p-24 backdrop-blur-sm"
    >
      <Modal className="w-full max-w-xl mx-auto my-auto max-h-[85vh] flex flex-col rounded-xl border border-line bg-canvas shadow-2xl overflow-hidden outline-none animate-in fade-in zoom-in-95 duration-150">
        <Dialog className="flex flex-col h-full overflow-hidden outline-none">
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-line px-18 py-14">
            <div className="flex items-center gap-10">
              <div className="flex size-32 items-center justify-center rounded-lg border border-line bg-subtle text-primary">
                <HardDrive className="size-16" />
              </div>
              <div>
                <Heading slot="title" className="text-sm font-semibold text-primary">
                  User Storage & Quota Space
                </Heading>
                <p className="text-[11px] text-secondary">
                  Manage personal database capacity, reclaim storage with VACUUM, and configure
                  quota limits.
                </p>
              </div>
            </div>
            <Button
              onPress={() => onOpenChange(false)}
              className="inline-flex size-28 items-center justify-center rounded text-secondary hover:bg-subtle hover:text-primary outline-none"
            >
              <X className="size-16" />
            </Button>
          </div>

          {/* Content Body */}
          <div className="flex-1 overflow-y-auto p-18 flex flex-col gap-16">
            {error && (
              <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-10 text-[12px] text-red-500 flex items-center gap-8">
                <AlertTriangle className="size-14 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {vacuumSuccess && (
              <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-10 text-[12px] text-emerald-500 flex items-center gap-8">
                <Sparkles className="size-14 shrink-0" />
                <span>{vacuumSuccess}</span>
              </div>
            )}

            {/* Storage Usage Card */}
            <div className="rounded-lg border border-line bg-subtle/30 p-14 flex flex-col gap-10">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                    Total Used Space
                  </span>
                  <div className="flex items-baseline gap-8 mt-2">
                    <span className="text-xl font-bold font-mono text-primary">
                      {formatBytes(usedBytes)}
                    </span>
                    <span className="text-[12px] text-secondary font-mono">
                      {quotaBytes
                        ? `/ ${formatBytes(quotaBytes)} limit`
                        : "(No quota limit configured)"}
                    </span>
                  </div>
                </div>
                {quotaBytes ? (
                  <div
                    className={`rounded-full px-10 py-3 text-[11px] font-semibold font-mono ${
                      isExceeded
                        ? "bg-red-500/10 text-red-500 border border-red-500/30"
                        : isWarning
                          ? "bg-amber-500/10 text-amber-500 border border-amber-500/30"
                          : "bg-emerald-500/10 text-emerald-500 border border-emerald-500/30"
                    }`}
                  >
                    {percent}% used
                  </div>
                ) : null}
              </div>

              {quotaBytes ? (
                <div className="h-2 w-full overflow-hidden rounded-full bg-line">
                  <div
                    className={`h-full transition-[color,background-color,border-color,opacity,transform] duration-300 ${
                      isExceeded ? "bg-red-500" : isWarning ? "bg-amber-500" : "bg-indigo-500"
                    }`}
                    style={{ width: `${percent}%` }}
                  />
                </div>
              ) : null}

              {isExceeded && (
                <p className="text-[11px] text-red-500 flex items-center gap-6 mt-2">
                  <AlertTriangle className="size-13 shrink-0" />
                  <span>
                    Storage limit reached! Please delete unused databases or run VACUUM to free
                    space.
                  </span>
                </p>
              )}
            </div>

            {/* Personal Databases List */}
            <div>
              <div className="flex items-center justify-between mb-8">
                <h4 className="text-[12px] font-semibold text-primary">
                  Personal Databases ({databases.length})
                </h4>
                <button
                  type="button"
                  onClick={() => void onRefresh()}
                  className="inline-flex items-center gap-4 text-[11px] text-secondary hover:text-primary"
                >
                  <RefreshCw className="size-11" />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="divide-y divide-line rounded-lg border border-line bg-canvas overflow-hidden">
                {databases.length === 0 ? (
                  <div className="p-16 text-center text-[12px] text-secondary">
                    No private databases created yet.
                  </div>
                ) : (
                  databases.map((db) => {
                    const isVacuuming = vacuumingId === db.id;
                    return (
                      <div
                        key={db.id}
                        className="flex items-center justify-between p-12 hover:bg-subtle/30 transition-colors"
                      >
                        <div className="flex items-center gap-10 min-w-0 flex-1">
                          <Database className="size-15 shrink-0 text-indigo-500" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[12px] font-medium text-primary font-mono">
                              {db.name}
                            </p>
                            <p className="text-[11px] text-secondary">
                              Created {new Date(db.createdAt).toLocaleDateString()}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-12 shrink-0">
                          <span className="font-mono text-[11px] text-primary font-medium">
                            {db.sizeBytes ? formatBytes(db.sizeBytes) : "0 B"}
                          </span>

                          {/* Vacuum / Compact Button */}
                          <button
                            type="button"
                            onClick={() => void handleVacuum(db)}
                            disabled={isVacuuming}
                            className="inline-flex items-center gap-4 rounded border border-line px-8 py-4 text-[11px] text-secondary hover:bg-subtle hover:text-primary transition-colors disabled:opacity-50"
                            title="Compacts the database file and reclaims unused disk pages"
                          >
                            <Sparkles
                              className={`size-11 ${isVacuuming ? "animate-spin text-indigo-500" : ""}`}
                            />
                            <span>{isVacuuming ? "Compacting…" : "Vacuum"}</span>
                          </button>

                          {/* Delete Button */}
                          {onDeleteDatabase && (
                            <button
                              type="button"
                              onClick={() => void onDeleteDatabase(db.id)}
                              className="inline-flex items-center justify-center size-26 rounded text-red-500 hover:bg-red-500/10 transition-colors"
                              title="Delete database"
                            >
                              <Trash2 className="size-13" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Admin Policy Control Section */}
            {isAdmin && (
              <div className="rounded-lg border border-line bg-subtle/20 p-14 flex flex-col gap-10">
                <div className="flex items-center gap-8 text-primary">
                  <Settings className="size-14 text-indigo-500" />
                  <span className="text-[12px] font-semibold">Admin Quota Controls</span>
                </div>
                <p className="text-[11px] text-secondary">
                  Set the maximum storage quota allowed per user across all personal SQLite
                  databases. Leave empty for unlimited.
                </p>

                <div className="flex items-center gap-8 mt-4">
                  <div className="flex items-center gap-6 rounded border border-line bg-canvas px-8 py-4">
                    <input
                      type="number"
                      min="0"
                      step="50"
                      placeholder="Unlimited"
                      value={adminQuotaInput}
                      onChange={(e) => setAdminQuotaInput(e.target.value)}
                      className="w-28 text-[12px] font-mono text-primary bg-transparent outline-none"
                    />
                    <span className="text-[11px] text-secondary font-medium">MB</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleSaveAdminQuota()}
                    disabled={savingAdminQuota}
                    className="inline-flex items-center gap-4 rounded-control bg-primary px-12 py-5 text-[11px] font-medium text-canvas hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    {savingAdminQuota ? "Saving…" : "Update Limit"}
                  </button>

                  {adminSaveSuccess && (
                    <span className="text-[11px] text-emerald-500 font-medium">Saved!</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="shrink-0 border-t border-line px-18 py-10 flex justify-end">
            <Button
              onPress={() => onOpenChange(false)}
              className="inline-flex h-30 items-center justify-center rounded-control border border-line px-14 text-[12px] text-primary hover:bg-subtle outline-none"
            >
              Close
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
