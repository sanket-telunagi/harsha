import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { rootRoute } from "@/app/root";

export const showcaseRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/components",
  component: lazyRouteComponent(() => import("./showcase-page"), "ComponentShowcasePage"),
});
