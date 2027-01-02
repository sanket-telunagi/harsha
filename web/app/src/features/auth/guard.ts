import type { SetupStep } from "./api";
import { type AuthStatus, isUserInfo } from "./status";

const setupPaths: Record<SetupStep, string> = {
  token: "/setup",
  administrator: "/setup/administrator",
  authenticator: "/setup/authenticator",
  "recovery-codes": "/setup/recovery-codes",
  ready: "/setup/recovery-codes",
};

const setupOrder = [
  "/setup",
  "/setup/administrator",
  "/setup/authenticator",
  "/setup/recovery-codes",
] as const;

export function setupStepPath(step: SetupStep | null | undefined): string {
  if (!step) return "/setup";
  return setupPaths[step] ?? "/setup";
}

export function isPlatformAdmin(status: AuthStatus): boolean {
  return isUserInfo(status.user) && status.user.platformRole === "admin";
}

function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

export function defaultAuthenticatedPath(status: AuthStatus): string {
  if (!status.initialized) {
    return setupStepPath(status.setupStep);
  }
  if (status.stage === "mfa") return "/sign-in/verify";
  if (status.stage === "full") {
    if (status.team?.id) return "/workspace";
    if (isPlatformAdmin(status)) {
      return "/workspace";
    }
    switch (status.next) {
      case "create-team":
        return "/teams/new";
      case "choose-team":
        return "/teams";
      case "workbook":
        return "/workspace";
      case "account":
      case "pending":
      default:
        return "/account";
    }
  }
  return "/sign-in";
}

export function isAllowedTeamlessPath(pathname: string, status: AuthStatus): boolean {
  if (pathname === "/workspace") {
    return isPlatformAdmin(status) || status.allowPersonalWorkbook !== false;
  }
  if (pathname === "/account" || pathname === "/settings" || pathname.startsWith("/settings/"))
    return true;
  if (pathname === "/teams" || pathname === "/teams/pending") return true;
  if (pathname === "/teams/new") {
    return isPlatformAdmin(status) || Boolean(status.allowCreateTeam);
  }
  if (pathname === "/databases/workbook") {
    return status.allowPersonalWorkbook !== false;
  }
  if (pathname === "/databases/tables" || pathname.startsWith("/databases/tables/")) {
    return true;
  }
  if (pathname === "/notebooks" || pathname.startsWith("/notebooks/")) {
    return true;
  }
  if (pathname === "/ide" || pathname.startsWith("/ide/")) {
    return true;
  }
  if (pathname === "/email-builder" || pathname.startsWith("/email-builder/")) {
    return true;
  }
  if (pathname === "/tunnels" || pathname.startsWith("/tunnels/")) {
    return true;
  }
  if (pathname === "/api-studio" || pathname.startsWith("/api-studio/")) {
    return true;
  }
  if (pathname === "/api-client" || pathname.startsWith("/api-client/")) {
    return true;
  }
  if (pathname === "/load-testing" || pathname.startsWith("/load-testing/")) {
    return true;
  }
  if (pathname === "/schedules" || pathname.startsWith("/schedules/")) {
    return true;
  }
  if (pathname === "/tools" || pathname.startsWith("/tools/")) {
    return true;
  }
  if (isAdminPath(pathname)) {
    return isPlatformAdmin(status);
  }
  if (pathname === "/workspace" && isPlatformAdmin(status)) {
    return true;
  }
  return false;
}

function isSetupPath(pathname: string): boolean {
  return pathname === "/setup" || pathname.startsWith("/setup/");
}

function isMfaPath(pathname: string): boolean {
  return pathname === "/sign-in/verify" || pathname === "/sign-in/recovery-code";
}

function isResetPath(pathname: string): boolean {
  return pathname.startsWith("/reset-password");
}

function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/sign-in" ||
    pathname === "/sign-up" ||
    isResetPath(pathname) ||
    pathname === "/connection-error" ||
    pathname === "/design"
  );
}

function isTeamFlowPath(pathname: string): boolean {
  return (
    pathname.startsWith("/teams") ||
    pathname === "/workspace" ||
    pathname === "/account" ||
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/tunnels" ||
    pathname.startsWith("/tunnels/") ||
    pathname.startsWith("/databases/") ||
    pathname === "/notebooks" ||
    pathname.startsWith("/notebooks/") ||
    pathname === "/api-studio" ||
    pathname.startsWith("/api-studio/") ||
    pathname === "/api-client" ||
    pathname.startsWith("/api-client/") ||
    pathname === "/load-testing" ||
    pathname.startsWith("/load-testing/") ||
    pathname === "/schedules" ||
    pathname.startsWith("/schedules/") ||
    pathname === "/tools" ||
    pathname.startsWith("/tools/") ||
    pathname === "/ide" ||
    pathname.startsWith("/ide/") ||
    pathname === "/email-builder" ||
    pathname.startsWith("/email-builder/")
  );
}

export interface GuardRedirect {
  to: string;
  search?: Record<string, string>;
}

function adminDeniedRedirect(status: AuthStatus): GuardRedirect {
  if (status.team?.id) {
    return { to: "/workspace", search: { team: status.team.id } };
  }
  return { to: defaultAuthenticatedPath(status) };
}

export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (trimmed.includes("\\") || /[\r\n\t]/.test(trimmed)) return null;
  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? "";
  if (
    pathOnly === "/" ||
    pathOnly === "/sign-in" ||
    pathOnly.startsWith("/sign-in/") ||
    pathOnly === "/sign-up" ||
    pathOnly.startsWith("/setup") ||
    pathOnly.startsWith("/reset-password") ||
    pathOnly === "/connection-error"
  ) {
    return null;
  }
  return trimmed;
}

export function guardRedirect(status: AuthStatus, pathname: string): GuardRedirect | null {
  if (!status.initialized) {
    const required = setupStepPath(status.setupStep);
    if (!isSetupPath(pathname)) return { to: required };
    if (pathname === "/setup/complete") return { to: required };
    const requiredIndex = setupOrder.indexOf(required as (typeof setupOrder)[number]);
    const pathIndex = setupOrder.indexOf(pathname as (typeof setupOrder)[number]);
    if (pathIndex >= 0 && requiredIndex >= 0 && pathIndex <= requiredIndex) return null;
    if (pathname === required) return null;
    return { to: required };
  }

  if (status.stage === "setup") {
    const required = setupStepPath(status.setupStep);
    if (pathname === required) return null;
    return { to: required };
  }

  if (status.stage === "mfa") {
    if (isMfaPath(pathname) || pathname === "/sign-up") return null;
    return { to: "/sign-in/verify" };
  }

  if (status.stage === "full") {
    if (isAdminPath(pathname)) {
      return isPlatformAdmin(status) ? null : adminDeniedRedirect(status);
    }

    const workspaceTarget = status.team?.id
      ? { to: "/workspace", search: { team: status.team.id } }
      : null;

    if (status.team?.id) {
      if (
        pathname === "/sign-in" ||
        pathname === "/sign-up" ||
        isSetupPath(pathname) ||
        isMfaPath(pathname)
      ) {
        return workspaceTarget;
      }
      if (isTeamFlowPath(pathname)) return null;
      return workspaceTarget;
    }

    const required = defaultAuthenticatedPath(status);
    if (
      pathname === "/sign-in" ||
      pathname === "/sign-up" ||
      isMfaPath(pathname) ||
      isSetupPath(pathname)
    ) {
      return { to: required };
    }
    if (isAllowedTeamlessPath(pathname, status)) {
      return null;
    }
    if (isResetPath(pathname)) {
      return null;
    }
    return { to: required };
  }

  if (isPublicPath(pathname)) {
    return null;
  }

  const next = safeReturnPath(pathname);
  return next ? { to: "/sign-in", search: { next } } : { to: "/sign-in" };
}
