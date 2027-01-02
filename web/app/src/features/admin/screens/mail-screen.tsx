import { RotateCcw, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import { apiErrorState } from "../../auth/form";
import { adminApi, type AdminSmtpView } from "../api";
import { AdminCallout, AdminField } from "../components/admin-primitives";
import { SourceBadge } from "../components/source-badge";

export function AdminMailScreen() {
  const [view, setView] = useState<AdminSmtpView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [enabled, setEnabled] = useState(true);
  const [host, setHost] = useState("");
  const [port, setPort] = useState(587);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [sender, setSender] = useState("");
  const [tls, setTls] = useState(true);

  const [testEmail, setTestEmail] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const applyView = (v: AdminSmtpView) => {
    setView(v);
    setEnabled(v.enabled);
    setHost(v.host);
    setPort(v.port);
    setUsername(v.username);
    setPassword("");
    setClearPassword(false);
    setSender(v.sender);
    setTls(v.tls);
  };

  useEffect(() => {
    setLoading(true);
    adminApi
      .getMail()
      .then(applyView)
      .catch((err: unknown) => {
        toast.error(apiErrorState(err).formMessage ?? "Failed to load SMTP settings.");
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await adminApi.updateMail({
        enabled,
        host,
        port,
        username,
        password: password || undefined,
        clearPassword,
        sender,
        tls,
      });
      applyView(updated);
      toast.success("Encrypted SMTP override saved to database.");
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to save SMTP settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleClearOverride = async () => {
    try {
      const updated = await adminApi.clearMailOverride();
      applyView(updated);
      toast.success("Database SMTP override cleared.");
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to clear override.");
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testEmail.trim()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await adminApi.testMail(testEmail.trim());
      setTestResult(res);
      if (res.ok) toast.success("Test email sent.");
      else toast.error(res.message);
    } catch (err: unknown) {
      const msg = apiErrorState(err).formMessage ?? "SMTP test request failed.";
      setTestResult({ ok: false, message: msg });
    } finally {
      setTesting(false);
    }
  };

  if (loading && !view) {
    return (
      <div className="flex flex-col gap-12" aria-busy="true">
        <Skeleton className="h-[260px] rounded-lg" />
        <Skeleton className="h-[110px] rounded-lg" />
      </div>
    );
  }

  const locked = Boolean(view?.envLocked);

  return (
    <div className="flex flex-col gap-16">
      <form
        onSubmit={handleSave}
        className="flex flex-col gap-16 rounded-lg border border-line bg-field p-16"
      >
        <div className="flex flex-wrap items-start justify-between gap-10">
          <div>
            <div className="flex items-center gap-8">
              <h2 className="text-label-strong text-primary">Outbound SMTP (Option B — Encrypted DB Override)</h2>
              {view && <SourceBadge source={view.source} />}
            </div>
            <p className="mt-2 text-caption text-secondary">
              Precedence: <code className="font-mono">ENV</code> &gt;{" "}
              <code className="font-mono">DB (smtp_settings)</code> &gt;{" "}
              <code className="font-mono">tester.toml</code>. Passwords are AES-256-GCM encrypted
              and automatically participate in master-key rekey and <code className="font-mono">.testerbundle</code> backups.
            </p>
          </div>
          {view?.dbOverrideActive && !locked && (
            <Button variant="outline" size="sm" onClick={() => void handleClearOverride()}>
              <RotateCcw className="size-13" />
              Revert to config
            </Button>
          )}
        </div>

        {locked && (
          <AdminCallout variant="warn">
            SMTP settings are locked by environment variables (HARSHA_SMTP_HOST / TESTER_SMTP_HOST).
          </AdminCallout>
        )}

        <div className="flex items-center justify-between gap-12 rounded-md border border-line bg-subtle/40 px-12 py-10">
          <span className="text-label text-primary">Enable outbound SMTP delivery</span>
          <Switch
            disabled={locked}
            checked={enabled}
            onCheckedChange={setEnabled}
            aria-label="Enable outbound SMTP delivery"
          />
        </div>

        <div className="grid grid-cols-1 gap-12 sm:grid-cols-3">
          <AdminField label="SMTP Host" htmlFor="smtp-host" className="sm:col-span-2">
            <Input
              id="smtp-host"
              disabled={locked}
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="smtp.mailgun.org"
              className="h-34 px-10"
            />
          </AdminField>
          <AdminField label="Port" htmlFor="smtp-port">
            <Input
              id="smtp-port"
              disabled={locked}
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(Number(e.target.value) || 587)}
              className="h-34 px-10 tabular-nums"
            />
          </AdminField>
        </div>

        <div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
          <AdminField label="Username" htmlFor="smtp-username">
            <Input
              id="smtp-username"
              disabled={locked}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="postmaster@example.com"
              className="h-34 px-10"
            />
          </AdminField>
          <AdminField
            htmlFor="smtp-password"
            label={
              <span className="flex items-center gap-6">
                Password (write-only)
                {view?.passwordConfigured && <Badge variant="good">configured</Badge>}
              </span>
            }
          >
            <Input
              id="smtp-password"
              disabled={locked || clearPassword}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                view?.passwordConfigured
                  ? "Leave blank to keep existing password"
                  : "Enter SMTP password"
              }
              className="h-34 px-10"
            />
          </AdminField>
        </div>

        <div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
          <AdminField label="Sender Address" htmlFor="smtp-sender">
            <Input
              id="smtp-sender"
              disabled={locked}
              value={sender}
              onChange={(e) => setSender(e.target.value)}
              placeholder="noreply@example.com"
              className="h-34 px-10"
            />
          </AdminField>
          <div className="flex flex-wrap items-end gap-16 pb-6">
            <div className="flex items-center gap-8">
              <Switch
                disabled={locked}
                checked={tls}
                onCheckedChange={setTls}
                aria-label="Use STARTTLS"
              />
              <span className="text-label text-primary">Use STARTTLS</span>
            </div>
            {view?.passwordConfigured && !locked && (
              <div className="flex items-center gap-8">
                <Switch
                  checked={clearPassword}
                  onCheckedChange={setClearPassword}
                  aria-label="Clear stored password"
                />
                <span className="text-caption text-secondary">Clear stored password</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={saving || locked}>
            {saving ? "Saving…" : "Save SMTP settings"}
          </Button>
        </div>
      </form>

      <form
        onSubmit={handleSendTest}
        className="flex flex-col gap-12 rounded-lg border border-line bg-field p-16"
      >
        <div>
          <h3 className="text-label-strong text-primary">Send Test Email</h3>
          <p className="mt-2 text-caption text-secondary">
            Sends synchronously using the active resolved SMTP settings and prints the exact SMTP
            result below.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-8">
          <Input
            type="email"
            required
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
            placeholder="you@example.com"
            className="h-34 min-w-[240px] flex-1 px-10"
          />
          <Button type="submit" variant="outline" disabled={testing}>
            <Send className="size-13" />
            {testing ? "Sending…" : "Send test"}
          </Button>
        </div>
        {testResult && (
          <div
            className={`rounded-md border px-12 py-8 text-caption ${
              testResult.ok
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "border-line-error/30 bg-line-error/8 text-line-error"
            }`}
          >
            {testResult.message}
          </div>
        )}
      </form>
    </div>
  );
}
