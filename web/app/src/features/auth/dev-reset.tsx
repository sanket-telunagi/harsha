import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { TextAction } from "ui";
import { post } from "@/api/client";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { DevResetResponse, SetupTokenResponse } from "./api";
import { clearSessionClientStorage, invalidateAuthStatus } from "./status";

export interface DevResetButtonProps {
  prompt?: string;
  label?: string;
}

export function DevResetButton({
  prompt = "Development only.",
  label = "Reset local data",
}: DevResetButtonProps = {}) {
  const navigate = useNavigate();
  const [devMode, setDevMode] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    void import("./status")
      .then(({ fetchAuthStatus }) => fetchAuthStatus())
      .then((status) => setDevMode(status.devMode === true))
      .catch(() => setDevMode(false));
  }, []);

  if (!import.meta.env.DEV || !devMode) return null;

  const executeReset = () => {
    if (pending) return;
    setPending(true);
    void post<DevResetResponse>("/api/dev/reset", {})
      .then(async (data) => {
        clearSessionClientStorage();
        try {
          localStorage.removeItem("tester_installation_epoch");
        } catch {
          // ignore
        }
        invalidateAuthStatus();
        await post<SetupTokenResponse>("/api/setup/token", {
          setupToken: data.setupToken,
        });
        invalidateAuthStatus();
        await navigate({ to: "/setup/administrator" });
      })
      .finally(() => setPending(false));
  };

  return (
    <>
      <TextAction prompt={prompt} onPress={() => !pending && setConfirmOpen(true)}>
        {pending ? "Resetting…" : label}
      </TextAction>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Reset local Tester data?"
        description="This deletes all local Tester data on this machine and cannot be undone."
        confirmLabel="Reset data"
        destructive
        onConfirm={executeReset}
      />
    </>
  );
}
