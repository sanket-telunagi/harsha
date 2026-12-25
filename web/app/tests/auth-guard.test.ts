import { describe, expect, it } from "bun:test";
import type { AuthStatus } from "../src/features/auth";
import { guardRedirect } from "../src/features/auth";

describe("guardRedirect", () => {
  it("uninitialized state restricts all non-setup paths to current setup step", () => {
    const uninitStatus: AuthStatus = {
      initialized: false,
      setupStep: "token",
      stage: null,
      passwordReset: "administrator",
    };

    expect(guardRedirect(uninitStatus, "/workspace")).toEqual({ to: "/setup" });
    expect(guardRedirect(uninitStatus, "/teams")).toEqual({ to: "/setup" });
    expect(guardRedirect(uninitStatus, "/sign-in")).toEqual({ to: "/setup" });
    expect(guardRedirect(uninitStatus, "/setup")).toBeNull();
  });

  it("unauthenticated user on initialized system redirects to /sign-in for full and step urls", () => {
    const unauthStatus: AuthStatus = {
      initialized: true,
      setupStep: null,
      stage: null,
      passwordReset: "administrator",
    };

    // Public pages are allowed
    expect(guardRedirect(unauthStatus, "/sign-in")).toBeNull();
    expect(guardRedirect(unauthStatus, "/sign-up")).toBeNull();
    expect(guardRedirect(unauthStatus, "/reset-password")).toBeNull();
    expect(guardRedirect(unauthStatus, "/reset-password/sent")).toBeNull();
    expect(guardRedirect(unauthStatus, "/connection-error")).toBeNull();

    // Full authenticated URLs must redirect to /sign-in with a safe return-to path
    for (const path of [
      "/workspace",
      "/teams",
      "/teams/new",
      "/account",
      "/admin",
      "/databases/workbook",
      "/databases/tables",
      "/tunnels",
      "/api-studio",
      "/api-client",
      "/load-testing",
      "/schedules",
      "/ide",
    ]) {
      expect(guardRedirect(unauthStatus, path)).toEqual({ to: "/sign-in", search: { next: path } });
    }

    // Setup and other step URLs must redirect to /sign-in
    expect(guardRedirect(unauthStatus, "/setup")).toEqual({ to: "/sign-in" });
    expect(guardRedirect(unauthStatus, "/setup/administrator")).toEqual({ to: "/sign-in" });
    expect(guardRedirect(unauthStatus, "/setup/authenticator")).toEqual({ to: "/sign-in" });
    expect(guardRedirect(unauthStatus, "/setup/recovery-codes")).toEqual({ to: "/sign-in" });
    expect(guardRedirect(unauthStatus, "/setup/complete")).toEqual({ to: "/sign-in" });
    expect(guardRedirect(unauthStatus, "/sign-in/verify")).toEqual({ to: "/sign-in" });
    expect(guardRedirect(unauthStatus, "/sign-in/recovery-code")).toEqual({ to: "/sign-in" });

    // Random URLs must redirect to /sign-in with safe return-to path
    expect(guardRedirect(unauthStatus, "/random-endpoint")).toEqual({
      to: "/sign-in",
      search: { next: "/random-endpoint" },
    });
  });

  it("mfa stage user is restricted to MFA verification routes", () => {
    const mfaStatus: AuthStatus = {
      initialized: true,
      setupStep: null,
      stage: "mfa",
      passwordReset: "administrator",
    };

    expect(guardRedirect(mfaStatus, "/sign-in/verify")).toBeNull();
    expect(guardRedirect(mfaStatus, "/sign-in/recovery-code")).toBeNull();
    expect(guardRedirect(mfaStatus, "/sign-up")).toBeNull();

    expect(guardRedirect(mfaStatus, "/workspace")).toEqual({ to: "/sign-in/verify" });
    expect(guardRedirect(mfaStatus, "/teams")).toEqual({ to: "/sign-in/verify" });
    expect(guardRedirect(mfaStatus, "/account")).toEqual({ to: "/sign-in/verify" });
    expect(guardRedirect(mfaStatus, "/setup")).toEqual({ to: "/sign-in/verify" });
  });

  it("fully authenticated user cannot access login or setup steps", () => {
    const fullStatus: AuthStatus = {
      initialized: true,
      setupStep: null,
      stage: "full",
      passwordReset: "administrator",
      user: {
        id: "usr_1",
        email: "test@example.com",
        fullName: "Test User",
        platformRole: "member",
      },
      team: {
        id: "team_1",
        name: "Dev Team",
        role: "member",
      },
    };

    // Visiting sign-in or setup redirects to workspace
    expect(guardRedirect(fullStatus, "/sign-in")).toEqual({
      to: "/workspace",
      search: { team: "team_1" },
    });
    expect(guardRedirect(fullStatus, "/setup")).toEqual({
      to: "/workspace",
      search: { team: "team_1" },
    });
    expect(guardRedirect(fullStatus, "/setup/authenticator")).toEqual({
      to: "/workspace",
      search: { team: "team_1" },
    });

    // Allowed team paths are accessible
    expect(guardRedirect(fullStatus, "/workspace")).toBeNull();
    expect(guardRedirect(fullStatus, "/databases/workbook")).toBeNull();
    expect(guardRedirect(fullStatus, "/databases/tables")).toBeNull();
    expect(guardRedirect(fullStatus, "/load-testing")).toBeNull();
    expect(guardRedirect(fullStatus, "/schedules")).toBeNull();
    expect(guardRedirect(fullStatus, "/tunnels")).toBeNull();
    expect(guardRedirect(fullStatus, "/api-studio")).toBeNull();
    expect(guardRedirect(fullStatus, "/ide")).toBeNull();
    expect(guardRedirect(fullStatus, "/email-builder")).toBeNull();
    expect(guardRedirect(fullStatus, "/api-client")).toBeNull();
    expect(guardRedirect(fullStatus, "/settings")).toBeNull();

    const teamlessStatus: AuthStatus = {
      ...fullStatus,
      team: null,
    };
    expect(guardRedirect(teamlessStatus, "/email-builder")).toBeNull();
    expect(guardRedirect(teamlessStatus, "/api-client")).toBeNull();
    expect(guardRedirect(teamlessStatus, "/api-studio")).toBeNull();
    expect(guardRedirect(teamlessStatus, "/load-testing")).toBeNull();
    expect(guardRedirect(teamlessStatus, "/tunnels")).toBeNull();
    expect(guardRedirect(teamlessStatus, "/schedules")).toBeNull();
    expect(guardRedirect(teamlessStatus, "/tools")).toBeNull();
  });

  it("preserves safe return-to path when redirecting unauthenticated users and blocks open redirects", async () => {
    const { safeReturnPath } = await import("../src/features/auth/guard");
    expect(safeReturnPath("/api-client")).toBe("/api-client");
    expect(safeReturnPath("/databases/workbook?tab=1")).toBe("/databases/workbook?tab=1");
    expect(safeReturnPath("https://evil.example")).toBeNull();
    expect(safeReturnPath("//evil.example")).toBeNull();
    expect(safeReturnPath("/\\evil.example")).toBeNull();
    expect(safeReturnPath("/sign-in")).toBeNull();
    expect(safeReturnPath("/")).toBeNull();

    const anonStatus: AuthStatus = {
      initialized: true,
      setupStep: null,
      stage: null,
      passwordReset: "administrator",
      user: null,
      team: null,
    };
    expect(guardRedirect(anonStatus, "/api-client")).toEqual({
      to: "/sign-in",
      search: { next: "/api-client" },
    });
    expect(guardRedirect(anonStatus, "/")).toEqual({ to: "/sign-in" });
  });
});
