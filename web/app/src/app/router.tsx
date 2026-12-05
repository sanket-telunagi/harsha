import { createRoute, createRouter, redirect } from "@tanstack/react-router";
import {
  authLayoutRoute,
  authRoutes,
  connectionErrorRoute,
  defaultAuthenticatedPath,
  fetchAuthStatus,
} from "@/features/auth";
import { ApiError, NetworkError } from "../api/client";
import { designRoute } from "../design/route";
import { showcaseRoute } from "../features/showcase/route";
import { rootRoute } from "./root";

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: async () => {
    try {
      const status = await fetchAuthStatus();
      const to = defaultAuthenticatedPath(status);
      const search = status.team?.id && to === "/workspace" ? { team: status.team.id } : undefined;
      throw redirect({ to, search });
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
        throw redirect({ to: "/sign-in" });
      }
      throw error;
    }
  },
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  designRoute,
  showcaseRoute,
  connectionErrorRoute,
  authLayoutRoute.addChildren([...authRoutes]),
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
