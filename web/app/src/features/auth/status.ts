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
  installationEpoch?: string;
}

const INSTALLATION_EPOCH_KEY = "tester_installation_epoch";
const SESSION_SCOPE_KEY = "tester_session_scope";
export const SESSION_RESET_EVENT = "tester:session-reset";
let cached: AuthStatus | null | undefined;
let inflight: Promise<AuthStatus> | null = null;
let resetGeneration = 0;
const resetHandlers = new Set<() => void>();

export function getSessionResetGeneration(): number {
  return resetGeneration;
}

export function registerSessionResetHandler(handler: () => void): () => void {
  resetHandlers.add(handler);
  return () => {
    resetHandlers.delete(handler);
  };
}

function clearModuleSessionCaches(): void {
  resetGeneration += 1;
  for (const handler of resetHandlers) {
    try {
      handler();
    } catch {
      // ignore cache reset errors
    }
  }
  if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(SESSION_RESET_EVENT));
    } catch {
      // ignore event dispatch errors in restricted environments
    }
  }
}

export function clearSessionClientStorage(): void {
  try {
    if (typeof localStorage !== "undefined") {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (
          key &&
          (key.startsWith("tester_") ||
            key.startsWith("tester.") ||
            key.startsWith("loadtest_") ||
            key.startsWith("harsha_"))
        ) {
          if (key !== "tester_theme" && key !== INSTALLATION_EPOCH_KEY) {
            localStorage.removeItem(key);
          }
        }
      }
    }
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.clear();
    }
    if (typeof indexedDB !== "undefined") {
      indexedDB.deleteDatabase("harsha_runner_wal_v1");
    }
  } catch {
    // ignore storage access restrictions
  }
  clearModuleSessionCaches();
}

function syncInstallationEpoch(status: AuthStatus): void {
  try {
    if (typeof localStorage === "undefined") return;
    const serverEpoch =
      status.installationEpoch ?? (status.initialized ? "initialized" : "uninitialized");
    const storedEpoch = localStorage.getItem(INSTALLATION_EPOCH_KEY);

    if (!status.initialized) {
      const setupMarker = `setup:${serverEpoch}`;
      if (storedEpoch !== setupMarker) {
        clearSessionClientStorage();
        localStorage.setItem(INSTALLATION_EPOCH_KEY, setupMarker);
      }
      localStorage.removeItem(SESSION_SCOPE_KEY);
      return;
    }

    if (storedEpoch !== serverEpoch) {
      if (storedEpoch !== `setup:${serverEpoch}`) {
        clearSessionClientStorage();
      }
      localStorage.setItem(INSTALLATION_EPOCH_KEY, serverEpoch);
    }

    if (status.stage === "full") {
      const userId = isUserInfo(status.user) ? status.user.id : "";
      const teamId = status.team?.id ?? "";
      const scope = `${serverEpoch}:${userId}:${teamId}`;
      const prevScope = localStorage.getItem(SESSION_SCOPE_KEY);
      if (prevScope !== null && prevScope !== scope) {
        clearSessionClientStorage();
      }
      localStorage.setItem(SESSION_SCOPE_KEY, scope);
    } else if (status.stage === null) {
      localStorage.removeItem(SESSION_SCOPE_KEY);
    }
  } catch {
    // ignore storage access restrictions
  }
}

export function getCachedAuthStatus(): AuthStatus | null | undefined {
  return cached;
}

export function invalidateAuthStatus(): void {
  cached = undefined;
  inflight = null;
}

if (typeof window !== "undefined") {
  window.addEventListener("tester:auth-unauthorized", () => {
    invalidateAuthStatus();
  });
}

export async function fetchAuthStatus(force = false): Promise<AuthStatus> {
  if (!force && cached !== undefined) return cached as AuthStatus;
  if (!force && inflight) return inflight;

  inflight = get<AuthStatus>("/api/auth/status")
    .then((status) => {
      syncInstallationEpoch(status);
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
