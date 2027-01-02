import { Download, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import { BackupMigrationTab } from "../../auth/components/backup-migration-tab";
import { apiErrorState } from "../../auth/form";
import {
  adminApi,
  formatBytes,
  formatRelativeTime,
  type SnapshotListResponse,
  type SnapshotSettings,
} from "../api";

function SnapshotsSection() {
  const [data, setData] = useState<SnapshotListResponse | null>(null);
  const [settings, setSettings] = useState<SnapshotSettings>({
    enabled: false,
    intervalHours: 24,
    maxKeep: 7,
  });
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    adminApi
      .listSnapshots()
      .then((res) => {
        setData(res);
        setSettings(res.settings);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async () => {
    setCreating(true);
    try {
      const snap = await adminApi.createSnapshot();
      toast.success(`Created snapshot ${snap.filename} (${formatBytes(snap.bytes)}).`);
      load();
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to create snapshot.");
    } finally {
      setCreating(false);
    }
  };

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      const saved = await adminApi.updateSnapshotSettings(settings);
      setSettings(saved);
      toast.success("Snapshot schedule settings saved.");
      load();
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to save snapshot settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (filename: string) => {
    try {
      await adminApi.deleteSnapshot(filename);
      toast.success(`Deleted ${filename}.`);
      load();
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to delete snapshot.");
    }
  };

  return (
    <section className="flex flex-col gap-14 rounded-lg border border-line bg-field p-16">
      <div className="flex flex-wrap items-start justify-between gap-10">
        <div>
          <div className="flex items-center gap-8">
            <h2 className="text-label-strong text-primary">Local SQLite Snapshots</h2>
            <Badge variant={settings.enabled ? "good" : "warn"}>
              {settings.enabled ? "Scheduled" : "Unscheduled"}
            </Badge>
          </div>
          <p className="mt-2 text-caption text-secondary">
            Online backups verified with <code className="font-mono">PRAGMA quick_check</code> into{" "}
            <code className="font-mono">{data?.snapshotsDir ?? "<data_dir>/backups"}</code>.
          </p>
        </div>
        <Button size="sm" onClick={() => void handleCreate()} disabled={creating}>
          <Plus className="size-13" />
          {creating ? "Creating…" : "Create snapshot now"}
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-12 rounded-md border border-line bg-subtle/40 p-12">
        <div className="flex items-center gap-8 pb-4">
          <Switch
            checked={settings.enabled}
            onCheckedChange={(checked) => setSettings((s) => ({ ...s, enabled: checked }))}
            aria-label="Enable automatic snapshots"
          />
          <span className="text-label text-primary">Enable automatic snapshots</span>
        </div>
        <label className="flex flex-col gap-4 text-caption text-secondary">
          Interval (hours)
          <Input
            type="number"
            min={1}
            max={168}
            value={settings.intervalHours}
            onChange={(e) =>
              setSettings((s) => ({ ...s, intervalHours: Number(e.target.value) || 24 }))
            }
            className="h-30 w-[96px] px-8 text-caption tabular-nums"
          />
        </label>
        <label className="flex flex-col gap-4 text-caption text-secondary">
          Max keep
          <Input
            type="number"
            min={1}
            max={90}
            value={settings.maxKeep}
            onChange={(e) =>
              setSettings((s) => ({ ...s, maxKeep: Number(e.target.value) || 7 }))
            }
            className="h-30 w-[96px] px-8 text-caption tabular-nums"
          />
        </label>
        <Button size="sm" variant="outline" disabled={saving} onClick={() => void handleSaveSettings()}>
          {saving ? "Saving…" : "Save schedule"}
        </Button>
      </div>

      {!data || data.items.length === 0 ? (
        <div className="rounded-md border border-dashed border-line py-24 text-center text-caption text-secondary">
          No local snapshots yet. Click &ldquo;Create snapshot now&rdquo; to take a verified backup.
        </div>
      ) : (
        <div className="divide-y divide-line rounded-md border border-line">
          {data.items.map((item) => (
            <div key={item.filename} className="flex flex-wrap items-center justify-between gap-8 px-12 py-8 text-caption">
              <div className="flex flex-col">
                <span className="font-mono text-primary">{item.filename}</span>
                <span className="text-[11px] text-secondary tabular-nums">
                  {formatBytes(item.bytes)} · {formatRelativeTime(item.createdAt)}
                </span>
              </div>
              <div className="flex items-center gap-6">
                <a
                  href={`/api/admin/backup/snapshots/${encodeURIComponent(item.filename)}/download`}
                  className="inline-flex h-28 items-center gap-4 rounded-md border border-line-strong bg-field px-10 text-caption font-medium text-primary hover:bg-subtle"
                >
                  <Download className="size-13" />
                  Download
                </a>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Delete ${item.filename}`}
                  onClick={() => void handleDelete(item.filename)}
                >
                  <Trash2 className="size-13 text-secondary hover:text-line-error" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function AdminBackupScreen() {
  return (
    <div className="flex flex-col gap-20">
      <SnapshotsSection />
      <BackupMigrationTab />
    </div>
  );
}
