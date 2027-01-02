import {
  Activity,
  Archive,
  Blocks,
  CalendarClock,
  Cpu,
  FileSearch,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  type LucideIcon,
  Mail,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Sliders,
  Terminal,
  Users,
  UsersRound,
} from "lucide-react";

export interface AdminNavItem {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  description: string;
  keywords: string[];
  exact?: boolean;
}

export interface AdminNavGroup {
  id: string;
  label: string;
  items: AdminNavItem[];
}

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: "overview",
    label: "Overview",
    items: [
      {
        id: "overview",
        label: "Overview",
        path: "/admin",
        exact: true,
        icon: LayoutDashboard,
        description: "Platform metrics, Security Advisors, recent activity, and quick access.",
        keywords: ["admin", "dashboard", "overview", "summary", "metrics", "advisors"],
      },
      {
        id: "logs",
        label: "Request Logs",
        path: "/admin/logs",
        icon: ScrollText,
        description: "Isolated HTTP request log stream (logs.sqlite3) with traffic & latency charts.",
        keywords: ["logs", "http", "requests", "latency", "errors", "sse", "stream"],
      },
      {
        id: "audit",
        label: "Audit Events",
        path: "/admin/audit",
        icon: FileSearch,
        description: "Immutable trail of admin and security mutations with field diffs.",
        keywords: ["audit", "events", "trail", "diff", "compliance", "export"],
      },
      {
        id: "auth-events",
        label: "Auth Attempts",
        path: "/admin/auth-events",
        icon: ShieldCheck,
        description: "Sign-in, MFA, setup, and password reset attempt history.",
        keywords: ["auth", "login", "failed", "mfa", "brute force", "attempts"],
      },
    ],
  },
  {
    id: "access",
    label: "Access",
    items: [
      {
        id: "users",
        label: "Users",
        path: "/admin/users",
        icon: Users,
        description: "Create accounts, manage roles, disable access, and reset MFA.",
        keywords: ["users", "accounts", "members", "roles", "mfa", "invite"],
      },
      {
        id: "teams",
        label: "Teams",
        path: "/admin/teams",
        icon: UsersRound,
        description: "Manage workspaces, memberships, join requests, and invitations.",
        keywords: ["teams", "workspaces", "memberships", "invitations", "queues"],
      },
      {
        id: "sessions",
        label: "Sessions & Tokens",
        path: "/admin/sessions",
        icon: KeyRound,
        description: "Inspect and revoke active browser sessions and personal access tokens.",
        keywords: ["sessions", "tokens", "pat", "revoke", "security", "api keys"],
      },
    ],
  },
  {
    id: "controls",
    label: "Controls",
    items: [
      {
        id: "policies",
        label: "Policies & MFA",
        path: "/admin/policies",
        icon: Sliders,
        description: "Member privileges, TOTP policy, quotas, and personal authenticator.",
        keywords: ["policies", "settings", "totp", "mfa", "quota", "landing"],
      },
      {
        id: "modules",
        label: "Modules & Access",
        path: "/admin/modules",
        icon: Blocks,
        description: "Control visibility and RBAC mode across all 16 platform modules.",
        keywords: ["modules", "capabilities", "rbac", "features", "flags"],
      },
      {
        id: "mcp",
        label: "MCP Tools",
        path: "/admin/mcp",
        icon: Terminal,
        description: "Live JSON-RPC 2.0 console for testing registered MCP tools.",
        keywords: ["mcp", "tools", "jsonrpc", "rpc", "testing"],
      },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    items: [
      {
        id: "scheduler",
        label: "Scheduler & Crons",
        path: "/admin/scheduler",
        icon: CalendarClock,
        description: "Cross-tenant scheduled jobs, run history, and maintenance triggers.",
        keywords: ["scheduler", "cron", "jobs", "maintenance", "runs", "prune"],
      },
      {
        id: "backup",
        label: "Backup & Vault",
        path: "/admin/backup",
        icon: Archive,
        description: "Encrypted .testerbundle export/import, automatic snapshots, key backup & rekey.",
        keywords: ["backup", "restore", "bundle", "rekey", "vault", "snapshots"],
      },
      {
        id: "mail",
        label: "Mail (SMTP)",
        path: "/admin/mail",
        icon: Mail,
        description: "Encrypted DB SMTP override, fallback status, and live test email.",
        keywords: ["mail", "smtp", "email", "tls", "test"],
      },
      {
        id: "runtime",
        label: "Runtime & Config",
        path: "/admin/runtime",
        icon: Cpu,
        description: "System status, Security Advisors, effective config, and resource governance.",
        keywords: ["runtime", "status", "advisors", "config", "resources", "plugins", "runners"],
      },
      {
        id: "updates",
        label: "Updates & Doctor",
        path: "/admin/updates",
        icon: RefreshCw,
        description: "Air-gapped release state, trusted signing keys, and self-diagnosis.",
        keywords: ["updates", "tpatch", "doctor", "release", "keys", "health"],
      },
      {
        id: "storage",
        label: "Storage & Security",
        path: "/admin/storage",
        icon: HardDrive,
        description: "Data directory paths, security boundaries, and dev administration.",
        keywords: ["storage", "sqlite", "paths", "security", "database", "reset"],
      },
    ],
  },
];

export const ADMIN_NAV_ITEMS: AdminNavItem[] = ADMIN_NAV_GROUPS.flatMap((g) => g.items);

export const LEGACY_ADMIN_TAB_REDIRECTS: Record<string, string> = {
  overview: "/admin",
  teams: "/admin/teams",
  users: "/admin/users",
  storage: "/admin/storage",
  backup: "/admin/backup",
  policies: "/admin/policies",
  modules: "/admin/modules",
  mcp: "/admin/mcp",
  audit: "/admin/audit",
  sessions: "/admin/sessions",
  "auth-events": "/admin/auth-events",
  logs: "/admin/logs",
  scheduler: "/admin/scheduler",
  mail: "/admin/mail",
  runtime: "/admin/runtime",
  updates: "/admin/updates",
};

export function resolveLegacyAdminRedirect(tab: string | undefined): string | null {
  if (!tab) return null;
  const target = LEGACY_ADMIN_TAB_REDIRECTS[tab.trim().toLowerCase()];
  if (!target || target === "/admin") return null;
  return target;
}

export function findAdminNavItem(pathname: string): AdminNavItem | undefined {
  const exact = ADMIN_NAV_ITEMS.find((item) => item.exact && pathname === item.path);
  if (exact) return exact;
  return ADMIN_NAV_ITEMS.find((item) => !item.exact && pathname.startsWith(item.path));
}

export const ADMIN_OVERVIEW_ACTIVITY_ICON = Activity;
