import { redirect } from "@tanstack/react-router";
import { ApiError, NetworkError } from "@/api/client";
import { guardRedirect, safeReturnPath } from "./guard";
import { fetchAuthStatus } from "./status";

export async function loadAuthGuard(pathname: string) {
  try {
    const status = await fetchAuthStatus();
    const target = guardRedirect(status, pathname);
    if (target) {
      throw redirect({
        to: target.to,
        search: target.search,
      });
    }
    return { authStatus: status };
  } catch (error) {
    if (error && typeof error === "object" && "to" in error) {
      throw error;
    }
    if (error instanceof NetworkError) {
      throw redirect({ to: "/connection-error" });
    }
    if (
      error instanceof ApiError &&
      (error.status === 401 || error.status === 403 || error.status === 404)
    ) {
      if (
        pathname === "/sign-in" ||
        pathname === "/sign-up" ||
        pathname.startsWith("/reset-password")
      ) {
        return {
          authStatus: {
            initialized: true,
            setupStep: null,
            stage: null,
            passwordReset: "administrator",
          },
        };
      }
      const next = safeReturnPath(pathname);
      throw redirect({ to: "/sign-in", search: next ? { next } : undefined });
    }
    throw error;
  }
}
