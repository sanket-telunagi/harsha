import { createRoute, lazyRouteComponent, Outlet, redirect } from "@tanstack/react-router";
import { rootRoute } from "@/app/root";
import { AdminLayout } from "@/features/admin/admin-layout";
import { resolveLegacyAdminRedirect } from "@/features/admin/nav";
import { parseAdminSearch } from "@/features/admin/search";
import { safeReturnPath } from "./guard";
import { loadAuthGuard } from "./route-context";
import { ConnectionErrorScreen } from "./screens/connection-error";
import {
  ChooseNewPasswordScreen,
  PasswordUpdatedScreen,
  ResetPasswordScreen,
  ResetSentScreen,
} from "./screens/reset-password";
import {
  SetupAdministratorScreen,
  SetupAuthenticatorScreen,
  SetupCompleteScreen,
  SetupRecoveryCodesScreen,
  SetupTokenScreen,
} from "./screens/setup";
import { RecoveryCodeScreen, SignInScreen, VerifyAuthenticatorScreen } from "./screens/sign-in";
import { SignUpScreen } from "./screens/sign-up";
import { WorkspaceScreen } from "@/features/workspace";
import {
  ChooseTeamScreen,
  CreateFirstTeamScreen,
  TeamAccessPendingScreen,
} from "./screens/teams";

const teamSearch = (
  search: Record<string, unknown>,
): {
  team?: string;
  database?: string;
  connection?: string;
  notebook?: string;
  exampleSeed?: string;
  tab?: string;
} => ({
  ...(typeof search.team === "string" ? { team: search.team } : {}),
  ...(typeof search.database === "string" ? { database: search.database } : {}),
  ...(typeof search.connection === "string" ? { connection: search.connection } : {}),
  ...(typeof search.notebook === "string" ? { notebook: search.notebook } : {}),
  ...(typeof search.exampleSeed === "string" ? { exampleSeed: search.exampleSeed } : {}),
  ...(typeof search.tab === "string" ? { tab: search.tab } : {}),
});

const apiStudioSearch = (
  search: Record<string, unknown>,
): {
  team?: string;
  workspace?: string;
  doc?: string;
} => ({
  ...(typeof search.team === "string" ? { team: search.team } : {}),
  ...(typeof search.workspace === "string" ? { workspace: search.workspace } : {}),
  ...(typeof search.doc === "string" ? { doc: search.doc } : {}),
});

export const connectionErrorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/connection-error",
  component: ConnectionErrorScreen,
});

export const authLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "auth",
  component: () => <Outlet />,
  beforeLoad: ({ location }) => loadAuthGuard(location.pathname),
});

const parent = () => authLayoutRoute;

export const workspaceRoute = createRoute({
  getParentRoute: parent,
  path: "/workspace",
  validateSearch: teamSearch,
  component: WorkspaceScreen,
});

export const workbookRoute = createRoute({
  getParentRoute: parent,
  path: "/databases/workbook",
  validateSearch: teamSearch,
  component: lazyRouteComponent(
    () => import("@/features/databases/workbook-screen"),
    "WorkbookScreen",
  ),
});

export const tablesRoute = createRoute({
  getParentRoute: parent,
  path: "/databases/tables",
  validateSearch: teamSearch,
  component: lazyRouteComponent(() => import("@/features/tables/tables-screen"), "TablesScreen"),
});

export const notebooksRoute = createRoute({
  getParentRoute: parent,
  path: "/notebooks",
  validateSearch: teamSearch,
  component: lazyRouteComponent(
    () => import("@/features/notebooks/notebooks-screen"),
    "NotebooksScreen",
  ),
});

export const adminRoute = createRoute({
  getParentRoute: parent,
  path: "/admin",
  component: AdminLayout,
});

const adminIndexRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/",
  validateSearch: parseAdminSearch,
  beforeLoad: ({ search }) => {
    const legacyTarget = resolveLegacyAdminRedirect(search.tab);
    if (legacyTarget) {
      throw redirect({ to: legacyTarget });
    }
  },
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/overview-screen"),
    "AdminOverviewScreen",
  ),
});

const adminUsersRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/users",
  validateSearch: parseAdminSearch,
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/users-screen"),
    "AdminUsersScreen",
  ),
});

const adminTeamsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/teams",
  validateSearch: parseAdminSearch,
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/teams-screen"),
    "AdminTeamsScreen",
  ),
});

const adminSessionsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/sessions",
  validateSearch: parseAdminSearch,
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/sessions-screen"),
    "AdminSessionsScreen",
  ),
});

const adminAuditRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/audit",
  validateSearch: parseAdminSearch,
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/audit-screen"),
    "AdminAuditScreen",
  ),
});

const adminAuthEventsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/auth-events",
  validateSearch: parseAdminSearch,
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/auth-events-screen"),
    "AdminAuthEventsScreen",
  ),
});

const adminPoliciesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/policies",
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/policies-screen"),
    "AdminPoliciesScreen",
  ),
});

const adminModulesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/modules",
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/modules-screen"),
    "AdminModulesScreen",
  ),
});

const adminMcpRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/mcp",
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/mcp-screen"),
    "AdminMcpScreen",
  ),
});

const adminBackupRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/backup",
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/backup-screen"),
    "AdminBackupScreen",
  ),
});

const adminStorageRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/storage",
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/storage-screen"),
    "AdminStorageScreen",
  ),
});

const adminLogsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/logs",
  validateSearch: parseAdminSearch,
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/logs-screen"),
    "AdminLogsScreen",
  ),
});

const adminSchedulerRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/scheduler",
  validateSearch: parseAdminSearch,
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/scheduler-screen"),
    "AdminSchedulerScreen",
  ),
});

const adminMailRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/mail",
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/mail-screen"),
    "AdminMailScreen",
  ),
});

const adminRuntimeRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/runtime",
  validateSearch: parseAdminSearch,
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/runtime-screen"),
    "AdminRuntimeScreen",
  ),
});

const adminUpdatesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/updates",
  component: lazyRouteComponent(
    () => import("@/features/admin/screens/updates-screen"),
    "AdminUpdatesScreen",
  ),
});

const adminRouteTree = adminRoute.addChildren([
  adminIndexRoute,
  adminLogsRoute,
  adminAuditRoute,
  adminAuthEventsRoute,
  adminUsersRoute,
  adminTeamsRoute,
  adminSessionsRoute,
  adminPoliciesRoute,
  adminModulesRoute,
  adminMcpRoute,
  adminSchedulerRoute,
  adminBackupRoute,
  adminMailRoute,
  adminRuntimeRoute,
  adminUpdatesRoute,
  adminStorageRoute,
]);

export const tunnelsRoute = createRoute({
  getParentRoute: parent,
  path: "/tunnels",
  validateSearch: teamSearch,
  component: lazyRouteComponent(() => import("@/features/tunnels/tunnels-screen"), "TunnelsScreen"),
});

export const downloadsRoute = createRoute({
  getParentRoute: parent,
  path: "/downloads",
  validateSearch: teamSearch,
  component: lazyRouteComponent(
    () => import("@/features/downloads/downloads-screen"),
    "DownloadsScreen",
  ),
});

export const apiStudioRoute = createRoute({
  getParentRoute: parent,
  path: "/api-studio",
  validateSearch: apiStudioSearch,
  component: lazyRouteComponent(
    () => import("@/features/api-studio/api-studio-screen"),
    "ApiStudioScreen",
  ),
});

function ApiClientPendingFallback() {
  return (
    <div className="flex h-dvh w-full flex-col bg-canvas text-body">
      <div className="h-42 shrink-0 border-b border-line bg-canvas/80 px-14" />
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-[240px] shrink-0 flex-col gap-8 border-r border-line p-10 md:flex">
          <div className="h-24 w-3/4 animate-pulse rounded bg-subtle" />
          <div className="h-20 w-full animate-pulse rounded bg-subtle/70" />
          <div className="h-20 w-5/6 animate-pulse rounded bg-subtle/70" />
          <div className="h-20 w-4/5 animate-pulse rounded bg-subtle/70" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-10 p-14">
          <div className="h-36 w-full animate-pulse rounded-md bg-subtle/80" />
          <div className="h-28 w-2/3 animate-pulse rounded bg-subtle/60" />
          <div className="flex-1 animate-pulse rounded-md bg-subtle/40" />
        </div>
      </div>
    </div>
  );
}

export const apiClientRoute = createRoute({
  getParentRoute: parent,
  path: "/api-client",
  validateSearch: teamSearch,
  pendingMs: 0,
  pendingComponent: ApiClientPendingFallback,
  component: lazyRouteComponent(
    () => import("@/features/api-client/api-client-screen"),
    "ApiClientScreen",
  ),
});

export const loadTestingRoute = createRoute({
  getParentRoute: parent,
  path: "/load-testing",
  validateSearch: teamSearch,
  component: lazyRouteComponent(
    () => import("@/features/loadtesting/loadtesting-screen"),
    "LoadTestingScreen",
  ),
});

export const loadTestingRunMonitorRoute = createRoute({
  getParentRoute: parent,
  path: "/load-testing/runs/$runId",
  component: lazyRouteComponent(
    () => import("@/features/loadtesting/components/standalone-monitor-screen"),
    "StandaloneMonitorScreen",
  ),
});

export const schedulesRoute = createRoute({
  getParentRoute: parent,
  path: "/schedules",
  validateSearch: teamSearch,
  component: lazyRouteComponent(
    () => import("@/features/schedules/schedules-screen"),
    "SchedulesScreen",
  ),
});

export const toolsRoute = createRoute({
  getParentRoute: parent,
  path: "/tools",
  validateSearch: teamSearch,
  component: lazyRouteComponent(() => import("@/features/tools/gallery/tools-page"), "ToolsPage"),
});

export const toolDetailRoute = createRoute({
  getParentRoute: parent,
  path: "/tools/$toolId",
  component: lazyRouteComponent(
    () => import("@/features/tools/tool-runner-screen"),
    "ToolRunnerScreen",
  ),
});

export const toolEditRoute = createRoute({
  getParentRoute: parent,
  path: "/tools/$toolId/edit",
  component: lazyRouteComponent(
    () => import("@/features/tools/canvas/canvas-builder"),
    "CanvasBuilder",
  ),
});

export const pluginDetailRoute = createRoute({
  getParentRoute: parent,
  path: "/tools/p/$pluginId",
  component: lazyRouteComponent(
    () => import("@/features/plugins/plugin-runner-screen"),
    "PluginRunnerScreen",
  ),
});

export const ideRoute = createRoute({
  getParentRoute: parent,
  path: "/ide",
  validateSearch: teamSearch,
  component: lazyRouteComponent(() => import("@/features/ide/ide-screen"), "IdeScreen"),
});

export const emailBuilderRoute = createRoute({
  getParentRoute: parent,
  path: "/email-builder",
  validateSearch: teamSearch,
  component: lazyRouteComponent(
    () => import("@/features/email-builder/email-builder-screen"),
    "EmailBuilderScreen",
  ),
});

export const accountRoute = createRoute({
  getParentRoute: parent,
  path: "/account",
  component: lazyRouteComponent(() => import("./screens/account"), "AccountScreen"),
});

export const settingsRoute = createRoute({
  getParentRoute: parent,
  path: "/settings",
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    ...(typeof search.tab === "string" ? { tab: search.tab } : {}),
  }),
  component: lazyRouteComponent(
    () => import("@/features/settings/settings-screen"),
    "SettingsScreen",
  ),
});

const returnSearch = (search: Record<string, unknown>): { next?: string } => {
  const next = safeReturnPath(search.next);
  return next ? { next } : {};
};

export const authRoutes = [
  accountRoute,
  settingsRoute,
  adminRouteTree,
  createRoute({
    getParentRoute: parent,
    path: "/sign-in",
    validateSearch: returnSearch,
    component: SignInScreen,
  }),
  createRoute({ getParentRoute: parent, path: "/sign-up", component: SignUpScreen }),

  createRoute({
    getParentRoute: parent,
    path: "/sign-in/verify",
    validateSearch: returnSearch,
    component: VerifyAuthenticatorScreen,
  }),
  createRoute({
    getParentRoute: parent,
    path: "/sign-in/recovery-code",
    validateSearch: returnSearch,
    component: RecoveryCodeScreen,
  }),
  createRoute({ getParentRoute: parent, path: "/teams", component: ChooseTeamScreen }),
  createRoute({
    getParentRoute: parent,
    path: "/teams/pending",
    component: TeamAccessPendingScreen,
  }),
  createRoute({ getParentRoute: parent, path: "/teams/new", component: CreateFirstTeamScreen }),
  workspaceRoute,
  workbookRoute,
  tablesRoute,
  notebooksRoute,
  tunnelsRoute,
  downloadsRoute,
  apiStudioRoute,
  apiClientRoute,
  loadTestingRoute,
  loadTestingRunMonitorRoute,
  schedulesRoute,
  toolsRoute,
  toolDetailRoute,
  toolEditRoute,
  pluginDetailRoute,
  ideRoute,
  emailBuilderRoute,
  createRoute({ getParentRoute: parent, path: "/reset-password", component: ResetPasswordScreen }),
  createRoute({ getParentRoute: parent, path: "/reset-password/sent", component: ResetSentScreen }),
  createRoute({
    getParentRoute: parent,
    path: "/reset-password/new",
    component: ChooseNewPasswordScreen,
  }),
  createRoute({
    getParentRoute: parent,
    path: "/reset-password/done",
    component: PasswordUpdatedScreen,
  }),
  createRoute({ getParentRoute: parent, path: "/setup", component: SetupTokenScreen }),
  createRoute({
    getParentRoute: parent,
    path: "/setup/administrator",
    component: SetupAdministratorScreen,
  }),
  createRoute({
    getParentRoute: parent,
    path: "/setup/authenticator",
    component: SetupAuthenticatorScreen,
  }),
  createRoute({
    getParentRoute: parent,
    path: "/setup/recovery-codes",
    component: SetupRecoveryCodesScreen,
  }),
  createRoute({ getParentRoute: parent, path: "/setup/complete", component: SetupCompleteScreen }),
] as const;
