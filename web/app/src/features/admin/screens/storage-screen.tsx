import { useEffect, useState } from "react";
import { Notice } from "ui";
import { Skeleton } from "@/components/ui/skeleton";
import type { AdminDashboardResponse } from "../../auth/api";
import { DevResetButton } from "../../auth/dev-reset";
import { apiErrorState } from "../../auth/form";
import { adminApi } from "../api";

function formatInitializedAt(ms: number | null): string {
  if (ms === null) return "Not completed";
  return new Date(ms).toLocaleString();
}

export function AdminStorageScreen() {
  const [dashboard, setDashboard] = useState<AdminDashboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApi
      .getDashboard()
      .then(setDashboard)
      .catch((err: unknown) => {
        setError(apiErrorState(err).formMessage ?? "Failed to load storage paths.");
      });
  }, []);

  if (error) {
    return (
      <div className="rounded-lg border border-line-error/30 bg-line-error/8 px-14 py-10 text-caption text-line-error">
        {error}
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="flex flex-col gap-12" aria-busy="true">
        <Skeleton className="h-[110px] rounded-lg" />
        <Skeleton className="h-[130px] rounded-lg" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-16">
      <Notice title="Storage paths">
        <div className="flex flex-col gap-4 text-body">
          <div>
            <span className="font-medium text-primary">Data Directory:</span>{" "}
            <span className="font-mono text-caption text-secondary">{dashboard.dataDirectory}</span>
          </div>
          <div>
            <span className="font-medium text-primary">SQLite Database:</span>{" "}
            <span className="font-mono text-caption text-secondary">{dashboard.databasePath}</span>
          </div>
          <div>
            <span className="font-medium text-primary">Setup Completed:</span>{" "}
            <span className="text-secondary">{formatInitializedAt(dashboard.initializedAt)}</span>
          </div>
        </div>
      </Notice>

      <div className="rounded-lg border border-line bg-field p-16">
        <span className="text-label-strong text-primary">Security & Boundaries</span>
        <div className="mt-10 flex flex-col gap-8 text-body text-secondary">
          <div className="flex items-center gap-8">
            <span className="size-6 rounded-full bg-emerald-500" />
            <span>
              <strong className="text-primary">Origin Protection:</strong> Loopback & allowed
              origins enforced with CSRF web-client guard
            </span>
          </div>
          <div className="flex items-center gap-8">
            <span className="size-6 rounded-full bg-emerald-500" />
            <span>
              <strong className="text-primary">Multi-Factor Authentication:</strong> TOTP RFC 6238
              secrets encrypted with master data key
            </span>
          </div>
          <div className="flex items-center gap-8">
            <span className="size-6 rounded-full bg-emerald-500" />
            <span>
              <strong className="text-primary">Human-Session Admin Boundary:</strong> Personal
              access tokens and notebook tokens cannot call <code className="font-mono">/api/admin/*</code>
            </span>
          </div>
        </div>
      </div>

      {import.meta.env.DEV && (
        <div className="rounded-lg border border-line bg-field p-16">
          <span className="text-label-strong text-primary">Development Administration</span>
          <p className="mt-4 text-body text-secondary">
            Reset all local Tester database tables and re-issue a setup token. Restricted to
            platform administrators in development mode.
          </p>
          <div className="mt-12">
            <DevResetButton />
          </div>
        </div>
      )}
    </div>
  );
}
