import { useNavigate } from "@tanstack/react-router";
import { Code2, Download, Mail, Settings as SettingsIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { invalidateAuthStatus } from "@/features/auth";
import { post } from "../api/client";
import { executeThemeToggle } from "./theme";

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  isPlatformAdmin?: boolean;
}

interface PaletteAction {
  id: string;
  title: string;
  category: string;
  icon: ReactNode;
  badge?: string;
  keywords?: string[];
  run: () => void;
}

export function CommandPalette({ open, onClose, isPlatformAdmin = false }: CommandPaletteProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  const actions: PaletteAction[] = [
    {
      id: "account",
      title: "My Account - Profile",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
      ),
      keywords: ["profile", "account", "avatar", "user", "photo"],
      run: () => {
        onClose();
        void navigate({ to: "/settings", search: { tab: "profile" } });
      },
    },
    {
      id: "settings",
      title: "Settings & Appearance",
      category: "Suggestions",
      icon: <SettingsIcon className="size-16" />,
      keywords: [
        "settings",
        "appearance",
        "font",
        "typography",
        "theme",
        "dark",
        "editor",
        "preferences",
      ],
      run: () => {
        onClose();
        void navigate({ to: "/settings" });
      },
    },
    {
      id: "workspace",
      title: "Workspace - Overview",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect width="7" height="7" x="3" y="3" rx="1" />
          <rect width="7" height="7" x="14" y="3" rx="1" />
          <rect width="7" height="7" x="14" y="14" rx="1" />
          <rect width="7" height="7" x="3" y="14" rx="1" />
        </svg>
      ),
      keywords: ["team", "home", "dashboard", "workspace"],
      run: () => {
        onClose();
        void navigate({ to: "/workspace" });
      },
    },
    {
      id: "workbook",
      title: "Databases - Workbook",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2" />
        </svg>
      ),
      keywords: ["database", "workbook", "sql", "query", "tables", "explorer"],
      run: () => {
        onClose();
        void navigate({ to: "/databases/workbook" });
      },
    },
    {
      id: "tables",
      title: "Databases - Tables & Datasets",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <path d="M3 9h18" />
          <path d="M3 15h18" />
          <path d="M9 3v18" />
        </svg>
      ),
      keywords: ["table", "tables", "dataset", "datasets", "notion", "grid", "database", "matrix"],
      run: () => {
        onClose();
        void navigate({ to: "/databases/tables" });
      },
    },
    {
      id: "email-builder",
      title: "Email Builder - Templates & Reports",
      category: "Suggestions",
      icon: <Mail className="size-16" />,
      keywords: ["email", "builder", "mjml", "outlook", "template", "report", "newsletter"],
      run: () => {
        onClose();
        void navigate({ to: "/email-builder" });
      },
    },
    {
      id: "notebooks",
      title: "Databases - Marimo Notebooks",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
          <polyline points="14 2 14 8 20 8" />
          <path d="m10 13-2 2 2 2" />
          <path d="m14 17 2-2-2-2" />
        </svg>
      ),
      keywords: ["marimo", "notebook", "notebooks", "python", "reactive", "data"],
      run: () => {
        onClose();
        void navigate({ to: "/notebooks" });
      },
    },
    {
      id: "api-client",
      title: "API - API Client",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m22 2-7 20-4-9-9-4Z" />
          <path d="M22 2 11 13" />
        </svg>
      ),
      keywords: ["api", "client", "http", "rest", "postman", "fetch", "curl", "request"],
      run: () => {
        onClose();
        void navigate({ to: "/api-client" });
      },
    },
    {
      id: "load-testing",
      title: "Load Testing",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />
          <path d="M12 2v2" />
          <path d="M12 20v2" />
          <path d="m4.93 4.93 1.41 1.41" />
          <path d="m17.66 17.66 1.41 1.41" />
          <path d="M2 12h2" />
          <path d="M20 12h2" />
          <path d="m6.34 17.66-1.41 1.41" />
          <path d="m19.07 4.93-1.41 1.41" />
        </svg>
      ),
      keywords: ["load", "k6", "performance", "scenario", "runner", "stress"],
      run: () => {
        onClose();
        void navigate({ to: "/load-testing" });
      },
    },
    {
      id: "schedules",
      title: "Schedules & Crons",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="10" />
          <polyline points="12 6 12 12 16 14" />
        </svg>
      ),
      keywords: ["schedules", "cron", "cronjob", "periodic", "timer", "automation", "scheduler"],
      run: () => {
        onClose();
        void navigate({ to: "/schedules" });
      },
    },
    {
      id: "tools",
      title: "Tools & Widgets Gallery",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
        </svg>
      ),
      keywords: [
        "tools",
        "widgets",
        "custom",
        "builder",
        "canvas",
        "gallery",
        "workflow",
        "interactive",
      ],
      run: () => {
        onClose();
        void navigate({ to: "/tools" });
      },
    },
    {
      id: "ide",
      title: "Code IDE - Workspace & Editor",
      category: "Suggestions",
      icon: <Code2 className="size-16" />,
      keywords: ["ide", "code", "editor", "monaco", "terminal", "files", "explorer", "workspace"],
      run: () => {
        onClose();
        void navigate({ to: "/ide" });
      },
    },
    {
      id: "tunnels",
      title: "Network - Tunnels",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden
        >
          <circle cx="6" cy="19" r="3" />
          <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" />
          <circle cx="18" cy="5" r="3" />
        </svg>
      ),
      keywords: ["tunnel", "ssh", "bastion", "jump", "network", "access", "vpc"],
      run: () => {
        onClose();
        void navigate({ to: "/tunnels" });
      },
    },
    {
      id: "downloads",
      title: "Network - Remote Downloads",
      category: "Suggestions",
      icon: <Download className="size-16" />,
      keywords: [
        "download",
        "downloads",
        "sftp",
        "ssh",
        "scp",
        "transfer",
        "remote",
        "files",
        "folder",
        "resume",
        "zstd",
      ],
      run: () => {
        onClose();
        void navigate({ to: "/downloads" });
      },
    },
    ...(isPlatformAdmin
      ? [
          {
            id: "admin",
            title: "Admin - Dashboard",
            category: "Suggestions",
            badge: "Admin",
            icon: (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
              </svg>
            ),
            keywords: ["admin", "users", "storage", "settings", "platform"],
            run: () => {
              onClose();
              void navigate({ to: "/admin" });
            },
          },
          {
            id: "mcp",
            title: "MCP Tools - Testing Suite",
            category: "Suggestions",
            badge: "Admin",
            icon: (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="4 17 10 11 4 5" />
                <line x1="12" y1="19" x2="20" y2="19" />
              </svg>
            ),
            keywords: ["mcp", "tools", "rpc", "testing", "runner"],
            run: () => {
              onClose();
              void navigate({ to: "/admin", search: { tab: "mcp" } });
            },
          },
        ]
      : []),
    {
      id: "teams",
      title: "Switch Team - Workspaces",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      ),
      keywords: ["team", "switch", "organization", "workspace"],
      run: () => {
        onClose();
        void navigate({ to: "/teams" });
      },
    },
    {
      id: "requests",
      title: "Join Requests - Access",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <line x1="19" y1="8" x2="19" y2="14" />
          <line x1="22" y1="11" x2="16" y2="11" />
        </svg>
      ),
      keywords: ["requests", "members", "access", "join", "approval"],
      run: () => {
        onClose();
        void navigate({ to: "/workspace" });
      },
    },
    {
      id: "theme",
      title: "Theme - Toggle Dark / Light",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
      ),
      keywords: ["theme", "dark", "light", "mode", "color"],
      run: () => {
        onClose();
        executeThemeToggle();
      },
    },
    {
      id: "design",
      title: "Design System - Gallery",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
          <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
          <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
          <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
          <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
        </svg>
      ),
      keywords: ["design", "system", "tokens", "components", "palette"],
      run: () => {
        onClose();
        void navigate({ to: "/design" });
      },
    },
    {
      id: "sign-out",
      title: "Sign Out - Account",
      category: "Suggestions",
      icon: (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <polyline points="16 17 21 12 16 7" />
          <line x1="21" x2="9" y1="12" y2="12" />
        </svg>
      ),
      keywords: ["sign out", "logout", "exit", "disconnect"],
      run: () => {
        onClose();
        void post("/api/auth/sign-out").finally(() => {
          invalidateAuthStatus();
          void navigate({ to: "/sign-in" });
        });
      },
    },
  ];

  const filtered = actions.filter((a) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase().trim();
    return (
      a.title.toLowerCase().includes(q) || (a.keywords && a.keywords.some((k) => k.includes(q)))
    );
  });

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (open) onClose();
      }
      if (event.key === "Escape" && open) {
        onClose();
      }
      if (event.key === "ArrowDown" && open) {
        event.preventDefault();
        setSelectedIndex((prev) => (prev < filtered.length - 1 ? prev + 1 : 0));
      }
      if (event.key === "ArrowUp" && open) {
        event.preventDefault();
        setSelectedIndex((prev) => (prev > 0 ? prev - 1 : filtered.length - 1));
      }
      if (event.key === "Enter" && open && filtered[selectedIndex]) {
        event.preventDefault();
        filtered[selectedIndex].run();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose, filtered, selectedIndex]);

  // Reset query and selectedIndex when modal opens
  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
    }
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[14vh] backdrop-blur-xs px-16"
      onClick={onClose}
    >
      <div
        className="glass-card gloss-specular w-full max-w-480 overflow-hidden rounded-2xl border border-line/80 p-12 shadow-2xl transition-all"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Box matching the mockup */}
        <div className="flex h-42 w-full items-center gap-10 rounded-xl border border-line/70 bg-field/80 px-12 transition-all focus-within:border-line-focus focus-within:bg-field focus-within:ring-2 focus-within:ring-line-focus/20 shadow-2xs">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-placeholder shrink-0"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            autoFocus
            type="text"
            placeholder="Type a command or search..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            className="w-full bg-transparent text-body text-primary placeholder:text-placeholder outline-none"
          />
        </div>

        {/* Section Header */}
        <div className="px-10 pt-10 pb-4 text-caption font-medium text-secondary">Suggestions</div>

        {/* Results List */}
        <div className="flex max-h-300 flex-col gap-2 overflow-y-auto pt-2 pb-4">
          {filtered.length > 0 ? (
            filtered.map((action, index) => {
              const isSelected = index === selectedIndex;
              return (
                <button
                  key={action.id}
                  type="button"
                  onClick={action.run}
                  onMouseEnter={() => setSelectedIndex(index)}
                  className={`flex w-full items-center gap-12 rounded-xl px-12 py-9 text-left text-body transition-colors ${
                    isSelected
                      ? "bg-pastel-lavender/50 text-primary font-medium border border-pastel-lavender-border/80 shadow-2xs"
                      : "text-secondary hover:bg-subtle/80 hover:text-primary border border-transparent"
                  }`}
                >
                  <span
                    className={`shrink-0 ${isSelected ? "text-pastel-lavender-text font-semibold" : "text-secondary"}`}
                  >
                    {action.icon}
                  </span>
                  <span className="flex-1 truncate text-body">{action.title}</span>
                  {action.badge && (
                    <span className="rounded-full pastel-pill-cyan px-6 py-0.5 text-[9px] font-semibold tabular-nums shadow-2xs uppercase">
                      {action.badge}
                    </span>
                  )}
                </button>
              );
            })
          ) : (
            <p className="px-12 py-16 text-center text-caption text-secondary">
              No matching commands found.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
