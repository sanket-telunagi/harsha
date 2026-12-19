import { get, NetworkError } from "@/api/client";
import type { AuthNext, AuthStage, SetupStep, TeamInfo, UserInfo } from "./api";

export interface AuthStatus {
  initialized: boolean;
  setupStep: SetupStep | null;
  stage: AuthStage | null;
  user?: UserInfo | { fullName?: string };
  team?: TeamInfo | null;
  next?: AuthNext | null;
  passwordReset: "email" | "administrator";
  totpDisabled?: boolean;
  totpMode?: "all" | "admin" | "off" | string;
  devMode?: boolean;
  allowPersonalWorkbook?: boolean;
  allowCreateTeam?: boolean;
  defaultLandingPage?: string;
}

let cached: AuthStatus | null | undefined;
let inflight: Promise<AuthStatus> | null = null;

export function clearSessionClientStorage(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.startsWith("tester_") ||
          key.startsWith("tester.") ||
          key.startsWith("loadtest_draft_"))
      ) {
        if (key !== "tester_theme") {
          localStorage.removeItem(key);
        }
      }
    }
    sessionStorage.clear();
  } catch {
    // ignore storage access restrictions
  }
}

export function invalidateAuthStatus(): void {
  cached = undefined;
  inflight = null;
}

export async function fetchAuthStatus(force = false): Promise<AuthStatus> {
  if (!force && cached !== undefined) return cached as AuthStatus;
  if (!force && inflight) return inflight;

  inflight = get<AuthStatus>("/api/auth/status")
    .then((status) => {
      cached = status;
      inflight = null;
      return status;
    })
    .catch((error: unknown) => {
      inflight = null;
      if (error instanceof NetworkError) {
        cached = null;
        throw error;
      }
      throw error;
    });

  return inflight;
}

export function isUserInfo(user: AuthStatus["user"]): user is UserInfo {
  return (
    user !== undefined &&
    user !== null &&
    "email" in user &&
    typeof (user as UserInfo).email === "string"
  );
}
