import type { SetupStep } from "./api";
import type { AuthStatus } from "./status";

export type SetupAuthMode = Pick<AuthStatus, "totpMode" | "totpDisabled"> | null | undefined;

export const setupSteps = ["Administrator", "Authenticator", "Recovery codes", "Complete"] as const;
export const setupStepsNoMfa = ["Administrator", "Complete"] as const;

export const setupEyebrow = "Initialize tester";

export function isAdminMfaEnabled(status: SetupAuthMode): boolean {
  if (!status) return true;
  if (status.totpDisabled === true) return false;
  if (status.totpMode === "off") return false;
  return true;
}

export function getSetupSteps(status: SetupAuthMode): readonly string[] {
  return isAdminMfaEnabled(status) ? setupSteps : setupStepsNoMfa;
}

export function getSetupStepIndex(
  step: SetupStep | null | undefined,
  status: SetupAuthMode,
): number {
  if (!isAdminMfaEnabled(status)) {
    return step === "ready" ? 1 : 0;
  }
  switch (step) {
    case "authenticator":
      return 1;
    case "recovery-codes":
      return 2;
    case "ready":
      return 3;
    default:
      return 0;
  }
}
