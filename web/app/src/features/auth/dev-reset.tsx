import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { TextAction } from "ui";
import { post } from "@/api/client";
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

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    void import("./status")
      .then(({ fetchAuthStatus }) => fetchAuthStatus())
      .then((status) => setDevMode(status.devMode === true))
      .catch(() => setDevMode(false));
  }, []);

  if (!import.meta.env.DEV || !devMode) return null;

  const reset = () => {
    if (pending) return;
    const ok = window.confirm(
      "Reset all local Tester data on this machine? This cannot be undone.",
    );
    if (!ok) return;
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
    <TextAction prompt={prompt} onPress={reset}>
      {pending ? "Resetting…" : label}
    </TextAction>
  );
}
