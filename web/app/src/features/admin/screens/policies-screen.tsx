import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { FormMessage, InlineCode, Notice } from "ui";
import { get, post } from "@/api/client";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import type {
  MfaSetupResponse,
  MfaStatusResponse,
  MfaVerifyResponse,
  PlatformSettings,
  UpdatePlatformSettingsRequest,
} from "../../auth/api";
import { apiErrorState } from "../../auth/form";
import { invalidateAuthStatus } from "../../auth/status";
import { adminApi } from "../api";

function AdminMfaManagementCard() {
  const [mfaStatus, setMfaStatus] = useState<MfaStatusResponse | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [setupKey, setSetupKey] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaSuccess, setMfaSuccess] = useState<string | null>(null);
  const [confirmDisableMfa, setConfirmDisableMfa] = useState(false);

  const loadStatus = () => {
    get<MfaStatusResponse>("/api/auth/mfa/status")
      .then(setMfaStatus)
      .catch(() => {});
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handleStartSetup = async () => {
    setMfaError(null);
    setMfaSuccess(null);
    setRecoveryCodes(null);
    try {
      const payload = mfaStatus?.configured ? { currentPassword } : undefined;
      const res = await post<MfaSetupResponse>("/api/auth/mfa/setup", payload);
      setQrSvg(res.qrSvg);
      setSetupKey(res.setupKey);
      setCurrentPassword("");
      setSettingUp(true);
    } catch (err) {
      setMfaError(apiErrorState(err).formMessage ?? "Failed to initialize authenticator setup.");
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifying(true);
    setMfaError(null);
    try {
      const res = await post<MfaVerifyResponse>("/api/auth/mfa/verify", {
        code: verifyCode.trim(),
      });
      setRecoveryCodes(res.recoveryCodes);
      setSettingUp(false);
      setVerifyCode("");
      setMfaSuccess("Authenticator configured. Save your recovery codes below.");
      loadStatus();
      invalidateAuthStatus();
    } catch (err) {
      setMfaError(
        apiErrorState(err).formMessage ?? "Invalid verification code. Check your app and retry.",
      );
    } finally {
      setVerifying(false);
    }
  };

  const executeDisableMfa = async () => {
    setMfaError(null);
    try {
      await post<{ ok: boolean }>("/api/auth/mfa/disable", { currentPassword });
      setMfaSuccess("Authenticator removed.");
      setCurrentPassword("");
      setSettingUp(false);
      setQrSvg(null);
      setRecoveryCodes(null);
      loadStatus();
      invalidateAuthStatus();
    } catch (err) {
      setMfaError(apiErrorState(err).formMessage ?? "Failed to disable authenticator.");
    }
  };

  return (
    <div className="flex flex-col gap-14 rounded-lg border border-line bg-field p-16">
      <div className="flex items-start justify-between gap-12">
        <div>
          <h3 className="text-label-strong text-primary">Admin Account Authenticator (TOTP)</h3>
          <p className="mt-2 text-caption text-secondary">
            Configure an authenticator app on your personal administrator account.
          </p>
        </div>
        {mfaStatus && (
          <span
            className={`inline-flex items-center rounded-full px-8 py-2 text-[11px] font-medium ${
              mfaStatus.configured
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : "bg-subtle text-secondary"
            }`}
          >
            {mfaStatus.configured ? "Configured & Active" : "Not Configured"}
          </span>
        )}
      </div>

      {mfaError && <FormMessage>{mfaError}</FormMessage>}
      <ConfirmDialog
        open={confirmDisableMfa}
        onOpenChange={setConfirmDisableMfa}
        title="Disable authenticator?"
        description="Your admin account will no longer require a TOTP code until re-enabled."
        confirmLabel="Disable"
        destructive
        onConfirm={() => void executeDisableMfa()}
      />
      {mfaSuccess && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-12 text-body text-emerald-700 dark:text-emerald-400">
          {mfaSuccess}
        </div>
      )}

      {recoveryCodes && recoveryCodes.length > 0 && (
        <div className="flex flex-col gap-10 rounded-md border border-emerald-500/30 bg-subtle p-14">
          <span className="text-label-strong text-primary">
            Emergency Recovery Codes (save securely)
          </span>
          <div className="grid grid-cols-2 gap-6 rounded border border-line bg-field p-10 font-mono text-body">
            {recoveryCodes.map((c, i) => (
              <span key={i} className="text-primary">
                {c}
              </span>
            ))}
          </div>
        </div>
      )}

      {!settingUp ? (
        <div className="flex flex-col gap-10">
          {mfaStatus?.configured && (
            <div className="flex max-w-[360px] flex-col gap-4">
              <label htmlFor="mfa-current-password" className="text-caption text-secondary">
                Current password (required to reconfigure or disable)
              </label>
              <input
                id="mfa-current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                className="h-34 rounded-md border border-line-strong bg-field px-10 text-body text-primary"
              />
            </div>
          )}
          <div className="flex items-center gap-10">
            <Button variant="outline" size="sm" onClick={() => void handleStartSetup()}>
              {mfaStatus?.configured ? "Reconfigure Authenticator" : "Setup Authenticator Now"}
            </Button>
            {mfaStatus?.configured && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  if (!currentPassword) {
                    setMfaError("Enter your current password to disable the authenticator.");
                    return;
                  }
                  setConfirmDisableMfa(true);
                }}
              >
                Disable Authenticator
              </Button>
            )}
          </div>
        </div>
      ) : (
        <form onSubmit={handleVerify} className="flex flex-col gap-14 border-t border-line pt-14">
          <div className="flex flex-col items-center gap-16 md:flex-row">
            {qrSvg && (
              <div
                className="flex size-[168px] shrink-0 items-center justify-center rounded border border-line bg-white p-8 [&>svg]:h-full [&>svg]:w-full"
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
            )}
            <div className="flex flex-col gap-6">
              <span className="text-label-strong text-primary">
                1. Scan QR code or enter manual key
              </span>
              {setupKey && (
                <div className="select-all rounded border border-line bg-subtle px-8 py-4 font-mono text-caption text-secondary">
                  Key: {setupKey}
                </div>
              )}
              <span className="mt-4 text-label-strong text-primary">
                2. Enter 6-digit verification code
              </span>
              <div className="flex items-center gap-8">
                <input
                  type="text"
                  maxLength={6}
                  placeholder="123456"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ""))}
                  className="h-34 w-[132px] rounded-md border border-line-strong bg-field px-10 text-center font-mono text-[14px] tracking-widest text-primary"
                  required
                />
                <Button type="submit" size="sm" disabled={verifying || verifyCode.length < 6}>
                  {verifying ? "Verifying…" : "Verify & Activate"}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSettingUp(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

export function AdminPoliciesScreen() {
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [allowPersonalWorkbook, setAllowPersonalWorkbook] = useState(true);
  const [allowCreateTeam, setAllowCreateTeam] = useState(false);
  const [defaultLandingPage, setDefaultLandingPage] = useState<"account" | "workbook" | "teams">(
    "account",
  );
  const [allowApiProxyPrivate, setAllowApiProxyPrivate] = useState(false);
  const [allowCustomToolMcp, setAllowCustomToolMcp] = useState(true);
  const [maxUserDatabaseSizeMb, setMaxUserDatabaseSizeMb] = useState<number | string>("");
  const [totpMode, setTotpMode] = useState<"all" | "admin" | "off">("all");

  useEffect(() => {
    setLoading(true);
    adminApi
      .getSettings()
      .then((res) => {
        setSettings(res.settings);
        setAllowPersonalWorkbook(res.settings.allowPersonalWorkbook);
        setAllowCreateTeam(res.settings.allowCreateTeam);
        setDefaultLandingPage(res.settings.defaultLandingPage);
        setAllowApiProxyPrivate(res.settings.allowApiProxyPrivateNetworks);
        setAllowCustomToolMcp(res.settings.allowCustomToolMcp ?? true);
        setMaxUserDatabaseSizeMb(res.settings.maxUserDatabaseSizeMb ?? "");
        setTotpMode(res.settings.totpMode ?? "all");
      })
      .catch((err: unknown) => {
        setError(apiErrorState(err).formMessage ?? "Failed to load platform policy settings.");
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const quotaVal =
        typeof maxUserDatabaseSizeMb === "number"
          ? maxUserDatabaseSizeMb
          : String(maxUserDatabaseSizeMb).trim()
            ? parseInt(String(maxUserDatabaseSizeMb).trim(), 10)
            : null;
      const payload: UpdatePlatformSettingsRequest = {
        allowPersonalWorkbook,
        allowCreateTeam,
        defaultLandingPage,
        allowApiProxyPrivateNetworks: allowApiProxyPrivate,
        allowCustomToolMcp,
        maxUserDatabaseSizeMb: quotaVal && !Number.isNaN(quotaVal) && quotaVal > 0 ? quotaVal : null,
        totpMode,
      };
      const res = await adminApi.updateSettings(payload);
      setSettings(res.settings);
      setSuccessMessage("Platform policies updated successfully.");
      toast.success("Platform policies saved.");
      invalidateAuthStatus();
    } catch (err: unknown) {
      setError(apiErrorState(err).formMessage ?? "Failed to update platform policy settings.");
    } finally {
      setSaving(false);
    }
  };

  if (loading && !settings) {
    return (
      <div className="flex flex-col gap-12" aria-busy="true" aria-label="Loading platform policies">
        <Skeleton className="h-[180px] w-full rounded-lg" />
        <Skeleton className="h-[140px] w-full rounded-lg" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-16">
      <Notice title="Teamless Member Privileges & Access Policies">
        Configure features available to authenticated members who have not yet joined a team
        workspace. Changes take effect immediately across all sessions and are audit-logged.
      </Notice>

      {error && <FormMessage>{error}</FormMessage>}
      {successMessage && (
        <div className="flex items-center gap-8 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-12 text-body text-emerald-700 dark:text-emerald-400">
          <Check className="size-14" />
          <span>{successMessage}</span>
        </div>
      )}

      <div className="flex flex-col gap-14 rounded-lg border border-line bg-field p-16">
        <div>
          <h3 className="text-label-strong text-primary">Member Self-Service Features</h3>
          <p className="mt-2 text-caption text-secondary">
            Control which sandbox capabilities standalone members can use before team approval.
          </p>
        </div>

        <div className="flex flex-col divide-y divide-line">
          <div className="flex items-start justify-between gap-16 py-12">
            <div className="flex flex-col gap-4">
              <span className="text-label-strong text-primary">Personal SQLite Workbook</span>
              <span className="max-w-[600px] text-caption text-secondary">
                Allows teamless users to create isolated local SQLite databases (
                <InlineCode>~/.tester/workbooks/&lt;user_id&gt;/</InlineCode>).
              </span>
            </div>
            <input
              type="checkbox"
              checked={allowPersonalWorkbook}
              onChange={(e) => setAllowPersonalWorkbook(e.target.checked)}
              className="mt-4 size-16 accent-primary cursor-pointer"
            />
          </div>

          <div className="flex items-start justify-between gap-16 py-12">
            <div className="flex flex-col gap-4">
              <span className="text-label-strong text-primary">Self-Service Team Creation</span>
              <span className="max-w-[600px] text-caption text-secondary">
                When enabled, any registered user can create a new team workspace.
              </span>
            </div>
            <input
              type="checkbox"
              checked={allowCreateTeam}
              onChange={(e) => setAllowCreateTeam(e.target.checked)}
              className="mt-4 size-16 accent-primary cursor-pointer"
            />
          </div>

          <div className="flex items-start justify-between gap-16 py-12">
            <div className="flex flex-col gap-4">
              <span className="text-label-strong text-primary">Custom Tools over MCP</span>
              <span className="max-w-[600px] text-caption text-secondary">
                Lets AI agents call custom tool actions marked "Expose to MCP" using{" "}
                <InlineCode>tools.execute</InlineCode>.
              </span>
            </div>
            <input
              type="checkbox"
              checked={allowCustomToolMcp}
              onChange={(e) => setAllowCustomToolMcp(e.target.checked)}
              data-testid="allow-custom-tool-mcp"
              className="mt-4 size-16 accent-primary cursor-pointer"
            />
          </div>

          <div className="flex items-start justify-between gap-16 py-12">
            <div className="flex flex-col gap-4">
              <span className="text-label-strong text-primary">Storage Quota Per User (MB)</span>
              <span className="max-w-[600px] text-caption text-secondary">
                Maximum disk space across all SQLite databases per user. Leave blank or 0 for
                unlimited.
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-6">
              <input
                type="number"
                min="0"
                step="50"
                placeholder="Unlimited"
                value={maxUserDatabaseSizeMb}
                onChange={(e) => setMaxUserDatabaseSizeMb(e.target.value)}
                className="h-32 w-[112px] rounded-md border border-line-strong bg-field px-10 text-label text-primary"
              />
              <span className="text-caption text-secondary">MB</span>
            </div>
          </div>

          <div className="flex items-start justify-between gap-16 py-12">
            <div className="flex flex-col gap-4">
              <span className="text-label-strong text-primary">API Studio: private networks</span>
              <span className="max-w-[600px] text-caption text-secondary">
                Lets the API Studio proxy reach RFC1918/private addresses. Loopback, link-local, and
                metadata addresses stay blocked.
              </span>
            </div>
            <input
              type="checkbox"
              aria-label="Allow API Studio to reach private networks"
              checked={allowApiProxyPrivate}
              onChange={(e) => setAllowApiProxyPrivate(e.target.checked)}
              className="mt-4 size-16 accent-primary cursor-pointer"
            />
          </div>
        </div>
      </div>

      <AdminMfaManagementCard />

      <div className="flex flex-col gap-14 rounded-lg border border-line bg-field p-16">
        <div>
          <h3 className="text-label-strong text-primary">Multi-Factor Authentication (TOTP 2FA)</h3>
          <p className="mt-2 text-caption text-secondary">
            Configure two-factor authentication requirements across the installation.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-12 md:grid-cols-3">
          {(
            [
              {
                value: "all",
                title: "Enforced for All",
                desc: "Mandatory TOTP authenticator setup for every account.",
              },
              {
                value: "admin",
                title: "Administrators Only",
                desc: "Required for platform admins; members sign in with password only.",
              },
              {
                value: "off",
                title: "Disabled",
                desc: "Two-factor authentication is completely disabled.",
              },
            ] as const
          ).map((opt) => (
            <label
              key={opt.value}
              className={`flex cursor-pointer flex-col gap-6 rounded-md border p-14 transition-colors ${
                totpMode === opt.value
                  ? "border-line-focus bg-subtle/70"
                  : "border-line bg-field hover:bg-subtle/30"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-label-strong text-primary">{opt.title}</span>
                <input
                  type="radio"
                  name="totpMode"
                  value={opt.value}
                  checked={totpMode === opt.value}
                  onChange={() => setTotpMode(opt.value)}
                />
              </div>
              <span className="text-caption text-secondary">{opt.desc}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-14 rounded-lg border border-line bg-field p-16">
        <div>
          <h3 className="text-label-strong text-primary">Default Post-Login Destination</h3>
          <p className="mt-2 text-caption text-secondary">
            Where teamless users land immediately after signing in.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-12 md:grid-cols-3">
          {(
            [
              {
                value: "account",
                title: "Profile & Access",
                desc: "Routes to /account with team status, requests, and MFA settings.",
              },
              {
                value: "workbook",
                title: "Personal Workbook",
                desc: "Routes to /databases/workbook sandbox explorer.",
              },
              {
                value: "teams",
                title: "Team Directory",
                desc: "Routes to /teams to join or browse available workspaces.",
              },
            ] as const
          ).map((opt) => {
            const disabled = opt.value === "workbook" && !allowPersonalWorkbook;
            return (
              <label
                key={opt.value}
                className={`flex flex-col gap-6 rounded-md border p-14 transition-colors ${
                  defaultLandingPage === opt.value
                    ? "border-line-focus bg-subtle/70"
                    : "border-line bg-field hover:bg-subtle/30"
                } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-label-strong text-primary">{opt.title}</span>
                  <input
                    type="radio"
                    name="defaultLandingPage"
                    value={opt.value}
                    disabled={disabled}
                    checked={defaultLandingPage === opt.value}
                    onChange={() => setDefaultLandingPage(opt.value)}
                  />
                </div>
                <span className="text-caption text-secondary">{opt.desc}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="flex justify-end pt-4">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving policies…" : "Save Policy Settings"}
        </Button>
      </div>
    </form>
  );
}
