import { AlertTriangle, CheckCircle2, Stethoscope, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { apiErrorState } from "../../auth/form";
import { adminApi, type DoctorReportResponse, type UpdatesStatusResponse } from "../api";

export function AdminUpdatesScreen() {
  const [status, setStatus] = useState<UpdatesStatusResponse | null>(null);
  const [doctor, setDoctor] = useState<DoctorReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningDoctor, setRunningDoctor] = useState(false);

  useEffect(() => {
    setLoading(true);
    adminApi
      .getUpdatesStatus()
      .then(setStatus)
      .catch((err: unknown) => {
        toast.error(apiErrorState(err).formMessage ?? "Failed to load update status.");
      })
      .finally(() => setLoading(false));
  }, []);

  const handleRunDoctor = async () => {
    setRunningDoctor(true);
    try {
      const report = await adminApi.runDoctor();
      setDoctor(report);
      if (report.ok) toast.success("Doctor check passed.");
      else toast.error(`Doctor reported ${report.errorCount} error(s).`);
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Doctor execution failed.");
    } finally {
      setRunningDoctor(false);
    }
  };

  if (loading && !status) {
    return <Skeleton className="h-[220px] rounded-lg" />;
  }

  return (
    <div className="flex flex-col gap-16">
      {status && (
        <section className="flex flex-col gap-14 rounded-lg border border-line bg-field p-16">
          <div className="flex flex-wrap items-center justify-between gap-10">
            <div>
              <h2 className="text-label-strong text-primary">Air-Gapped Release State</h2>
              <p className="text-caption text-secondary">
                {status.installDir
                  ? `Install root: ${status.installDir}`
                  : "Running from source / development checkout (no portable release-state.json)."}
              </p>
            </div>
            <Button onClick={() => void handleRunDoctor()} disabled={runningDoctor}>
              <Stethoscope className="size-14" />
              {runningDoctor ? "Running doctor…" : "Run Doctor"}
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-4 text-caption">
            <div className="rounded-md border border-line bg-subtle/40 p-10">
              <span className="text-secondary">Version</span>
              <div className="mt-4 font-mono text-primary">v{status.version}</div>
            </div>
            <div className="rounded-md border border-line bg-subtle/40 p-10">
              <span className="text-secondary">Git SHA / Build Seq</span>
              <div className="mt-4 font-mono text-primary">
                {status.gitSha.slice(0, 7)} | #{status.buildSeq}
              </div>
            </div>
            <div className="rounded-md border border-line bg-subtle/40 p-10">
              <span className="text-secondary">Active Release</span>
              <div className="mt-4 font-mono text-primary">{status.activeRelease || "—"}</div>
            </div>
            <div className="rounded-md border border-line bg-subtle/40 p-10">
              <span className="text-secondary">Previous / Rollback</span>
              <div className="mt-4 font-mono text-primary">{status.previousRelease || "—"}</div>
            </div>
          </div>

          {status.warnings.length > 0 && (
            <div className="flex flex-col gap-6 rounded-md border border-amber-500/30 bg-amber-500/10 p-12 text-caption text-amber-700 dark:text-amber-400">
              {status.warnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          {status.trustedKeys.length > 0 && (
            <div className="flex flex-col gap-6">
              <h3 className="text-caption font-medium text-secondary">Trusted signing keys</h3>
              <div className="divide-y divide-line rounded-md border border-line">
                {status.trustedKeys.map((k) => (
                  <div key={k.keyId} className="flex items-center justify-between px-12 py-8 text-caption">
                    <span className="font-mono text-primary">{k.keyId}</span>
                    <div className="flex items-center gap-8">
                      <span className="text-secondary">{k.expiresAt || "no expiry"}</span>
                      <Badge variant={k.revoked ? "bad" : "good"}>
                        {k.revoked ? "revoked" : "trusted"}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {doctor && (
        <section className="flex flex-col gap-12 rounded-lg border border-line bg-field p-16">
          <div className="flex items-center justify-between">
            <h2 className="text-label-strong text-primary">Self-Diagnosis Report</h2>
            <Badge variant={doctor.ok ? "good" : "bad"}>
              {doctor.ok
                ? "Healthy"
                : `${doctor.errorCount} error(s), ${doctor.warningCount} warning(s)`}
            </Badge>
          </div>
          <div className="divide-y divide-line rounded-md border border-line">
            {doctor.checks.map((c, idx) => (
              <div key={`${c.name}-${idx}`} className="flex items-start gap-10 p-12 text-caption">
                {c.status === "ok" ? (
                  <CheckCircle2 className="mt-1 size-15 shrink-0 text-emerald-500" />
                ) : c.status === "warn" ? (
                  <AlertTriangle className="mt-1 size-15 shrink-0 text-amber-500" />
                ) : (
                  <XCircle className="mt-1 size-15 shrink-0 text-line-error" />
                )}
                <div className="flex flex-col gap-2">
                  <span className="font-mono font-medium text-primary">{c.name}</span>
                  <span className="text-secondary">{c.message}</span>
                  {c.hint && <span className="text-[11px] text-placeholder">{c.hint}</span>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
