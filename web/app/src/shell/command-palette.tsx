import { useNavigate } from "@tanstack/react-router";
import {
  BookOpen,
  Clock,
  Code2,
  Download,
  FileCode2,
  Gauge,
  LayoutGrid,
  LogOut,
  Mail,
  Palette,
  Route,
  Search,
  Send,
  Settings as SettingsIcon,
  Shield,
  SunMoon,
  TableProperties,
  Terminal,
  User,
  UserPlus,
  Users,
  Wrench,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Kbd } from "@/components/ui/kbd";
import { invalidateAuthStatus } from "@/features/auth";
import { cn } from "@/lib/utils";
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
  category: "Navigation" | "Platform" | "Actions";
  icon: ReactNode;
  badge?: string;
  shortcut?: string;
  keywords?: string[];
  run: () => void;
}

function fuzzyMatch(query: string, text: string): boolean {
  const q = query.toLowerCase().trim();
  if (!q) return true;
  const target = text.toLowerCase();
  if (target.includes(q)) return true;
  let qi = 0;
  for (let ti = 0; ti < target.length && qi < q.length; ti++) {
    if (target[ti] === q[qi]) qi++;
  }
  return qi === q.length;
}

export function CommandPalette({ open, onClose, isPlatformAdmin = false }: CommandPaletteProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const actions = useMemo<PaletteAction[]>(
    () => [
      {
        id: "workspace",
        title: "Workspace — Overview",
        category: "Navigation",
        icon: <LayoutGrid className="size-15" />,
        keywords: ["team", "home", "dashboard", "workspace"],
        run: () => {
          onClose();
          void navigate({ to: "/workspace" });
        },
      },
      {
        id: "api-client",
        title: "API Client",
        category: "Navigation",
        icon: <Send className="size-15" />,
        keywords: ["api", "client", "http", "rest", "postman", "fetch", "curl", "request"],
        run: () => {
          onClose();
          void navigate({ to: "/api-client" });
        },
      },
      {
        id: "workbook",
        title: "Databases — Workbook",
        category: "Navigation",
        icon: <BookOpen className="size-15" />,
        keywords: ["database", "workbook", "sql", "query", "tables", "explorer"],
        run: () => {
          onClose();
          void navigate({ to: "/databases/workbook" });
        },
      },
      {
        id: "tables",
        title: "Databases — Tables & Datasets",
        category: "Navigation",
        icon: <TableProperties className="size-15" />,
        keywords: ["table", "tables", "dataset", "datasets", "notion", "grid", "database", "matrix"],
        run: () => {
          onClose();
          void navigate({ to: "/databases/tables" });
        },
      },
      {
        id: "notebooks",
        title: "Databases — Marimo Notebooks",
        category: "Navigation",
        icon: <FileCode2 className="size-15" />,
        keywords: ["marimo", "notebook", "notebooks", "python", "reactive", "data"],
        run: () => {
          onClose();
          void navigate({ to: "/notebooks" });
        },
      },
      {
        id: "load-testing",
        title: "Load Testing",
        category: "Navigation",
        icon: <Gauge className="size-15" />,
        keywords: ["load", "k6", "performance", "scenario", "runner", "stress"],
        run: () => {
          onClose();
          void navigate({ to: "/load-testing" });
        },
      },
      {
        id: "schedules",
        title: "Schedules & Crons",
        category: "Navigation",
        icon: <Clock className="size-15" />,
        keywords: ["schedules", "cron", "cronjob", "periodic", "timer", "automation", "scheduler"],
        run: () => {
          onClose();
          void navigate({ to: "/schedules" });
        },
      },
      {
        id: "tools",
        title: "Tools & Widgets Gallery",
        category: "Navigation",
        icon: <Wrench className="size-15" />,
        keywords: ["tools", "widgets", "custom", "builder", "canvas", "gallery", "workflow"],
        run: () => {
          onClose();
          void navigate({ to: "/tools" });
        },
      },
      {
        id: "ide",
        title: "Code IDE — Workspace & Editor",
        category: "Navigation",
        icon: <Code2 className="size-15" />,
        keywords: ["ide", "code", "editor", "monaco", "terminal", "files", "explorer"],
        run: () => {
          onClose();
          void navigate({ to: "/ide" });
        },
      },
      {
        id: "email-builder",
        title: "Email Builder — Templates & Reports",
        category: "Navigation",
        icon: <Mail className="size-15" />,
        keywords: ["email", "builder", "mjml", "outlook", "template", "report", "newsletter"],
        run: () => {
          onClose();
          void navigate({ to: "/email-builder" });
        },
      },
      {
        id: "tunnels",
        title: "Network — Tunnels",
        category: "Navigation",
        icon: <Route className="size-15" />,
        keywords: ["tunnel", "ssh", "bastion", "jump", "network", "access", "vpc"],
        run: () => {
          onClose();
          void navigate({ to: "/tunnels" });
        },
      },
      {
        id: "downloads",
        title: "Network — Remote Downloads",
        category: "Navigation",
        icon: <Download className="size-15" />,
        keywords: ["download", "sftp", "ssh", "scp", "transfer", "remote", "files", "zstd"],
        run: () => {
          onClose();
          void navigate({ to: "/downloads" });
        },
      },
      {
        id: "teams",
        title: "Switch Team",
        category: "Navigation",
        icon: <Users className="size-15" />,
        keywords: ["team", "switch", "organization", "workspace"],
        run: () => {
          onClose();
          void navigate({ to: "/teams" });
        },
      },
      {
        id: "requests",
        title: "Join Requests — Access",
        category: "Navigation",
        icon: <UserPlus className="size-15" />,
        keywords: ["requests", "members", "access", "join", "approval"],
        run: () => {
          onClose();
          void navigate({ to: "/workspace" });
        },
      },
      {
        id: "account",
        title: "My Account — Profile",
        category: "Navigation",
        icon: <User className="size-15" />,
        keywords: ["profile", "account", "avatar", "user", "photo"],
        run: () => {
          onClose();
          void navigate({ to: "/settings", search: { tab: "profile" } });
        },
      },
      {
        id: "settings",
        title: "Settings & Appearance",
        category: "Navigation",
        icon: <SettingsIcon className="size-15" />,
        keywords: ["settings", "appearance", "font", "typography", "theme", "dark", "editor"],
        run: () => {
          onClose();
          void navigate({ to: "/settings" });
        },
      },
      ...(isPlatformAdmin
        ? ([
            {
              id: "admin",
              title: "Admin Dashboard",
              category: "Platform",
              badge: "Admin",
              icon: <Shield className="size-15" />,
              keywords: ["admin", "users", "storage", "settings", "platform"],
              run: () => {
                onClose();
                void navigate({ to: "/admin" });
              },
            },
            {
              id: "mcp",
              title: "MCP Tools — Testing Suite",
              category: "Platform",
              badge: "Admin",
              icon: <Terminal className="size-15" />,
              keywords: ["mcp", "tools", "rpc", "testing", "runner"],
              run: () => {
                onClose();
                void navigate({ to: "/admin", search: { tab: "mcp" } });
              },
            },
          ] as PaletteAction[])
        : []),
      {
        id: "theme",
        title: "Toggle Dark / Light Theme",
        category: "Actions",
        icon: <SunMoon className="size-15" />,
        keywords: ["theme", "dark", "light", "mode", "color"],
        run: () => {
          onClose();
          executeThemeToggle();
        },
      },
      {
        id: "design",
        title: "Design System Gallery",
        category: "Actions",
        icon: <Palette className="size-15" />,
        keywords: ["design", "system", "tokens", "components", "palette"],
        run: () => {
          onClose();
          void navigate({ to: "/design" });
        },
      },
      {
        id: "sign-out",
        title: "Sign Out",
        category: "Actions",
        icon: <LogOut className="size-15" />,
        keywords: ["sign out", "logout", "exit", "disconnect"],
        run: () => {
          onClose();
          void post("/api/auth/sign-out").finally(() => {
            invalidateAuthStatus();
            void navigate({ to: "/sign-in" });
          });
        },
      },
    ],
    [isPlatformAdmin, navigate, onClose],
  );

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        fuzzyMatch(q, a.title) ||
        a.category.toLowerCase().includes(q.toLowerCase()) ||
        (a.keywords?.some((k) => fuzzyMatch(q, k)) ?? false),
    );
  }, [actions, query]);

  const grouped = useMemo(() => {
    const order: PaletteAction["category"][] = ["Navigation", "Platform", "Actions"];
    const map = new Map<PaletteAction["category"], Array<{ action: PaletteAction; index: number }>>();
    filtered.forEach((action, index) => {
      const list = map.get(action.category) ?? [];
      list.push({ action, index });
      map.set(action.category, list);
    });
    return order
      .map((category) => ({ category, items: map.get(category) ?? [] }))
      .filter((g) => g.items.length > 0);
  }, [filtered]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    setQuery("");
    setSelectedIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      previousFocusRef.current?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelectedIndex((prev) =>
          filtered.length === 0 ? 0 : prev < filtered.length - 1 ? prev + 1 : 0,
        );
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelectedIndex((prev) =>
          filtered.length === 0 ? 0 : prev > 0 ? prev - 1 : filtered.length - 1,
        );
      } else if (event.key === "Home") {
        event.preventDefault();
        setSelectedIndex(0);
      } else if (event.key === "End") {
        event.preventDefault();
        setSelectedIndex(Math.max(0, filtered.length - 1));
      } else if (event.key === "Enter" && filtered[selectedIndex]) {
        event.preventDefault();
        filtered[selectedIndex].run();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose, filtered, selectedIndex]);

  if (!open) return null;

  const activeItemId = filtered[selectedIndex] ? `cmd-opt-${filtered[selectedIndex].id}` : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-[14vh] px-16 backdrop-blur-[2px] animate-in fade-in-0 duration-150"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-[520px] overflow-hidden rounded-xl border border-line bg-popover shadow-2xl animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex h-44 w-full items-center gap-10 border-b border-line px-14">
          <Search aria-hidden="true" className="size-15 shrink-0 text-secondary" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-activedescendant={activeItemId}
            placeholder="Search commands or jump to..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            className="w-full bg-transparent text-body text-primary placeholder:text-placeholder outline-none"
          />
          <Kbd>Esc</Kbd>
        </div>

        {/* Grouped Results */}
        <div
          id="command-palette-listbox"
          role="listbox"
          className="max-h-[340px] overflow-y-auto p-6"
        >
          {grouped.length > 0 ? (
            grouped.map(({ category, items }, gIdx) => (
              <div key={category} className={gIdx > 0 ? "mt-6 pt-6 border-t border-line" : ""}>
                <div className="px-8 pb-4 text-eyebrow uppercase tracking-[0.06em] text-secondary">
                  {category}
                </div>
                <div className="flex flex-col gap-1">
                  {items.map(({ action, index }) => {
                    const isSelected = index === selectedIndex;
                    return (
                      <button
                        key={action.id}
                        id={`cmd-opt-${action.id}`}
                        ref={(el) => {
                          itemRefs.current[index] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={action.run}
                        onMouseEnter={() => setSelectedIndex(index)}
                        className={cn(
                          "flex h-34 w-full items-center gap-10 rounded-md px-10 text-left text-body transition-colors cursor-pointer outline-none",
                          isSelected
                            ? "bg-subtle text-primary font-medium"
                            : "text-secondary hover:bg-subtle/60 hover:text-primary",
                        )}
                      >
                        <span
                          className={cn(
                            "shrink-0",
                            isSelected ? "text-primary" : "text-secondary",
                          )}
                        >
                          {action.icon}
                        </span>
                        <span className="flex-1 truncate">{action.title}</span>
                        {action.badge && (
                          <span className="rounded-full border border-line bg-field px-7 py-0.5 text-[11px] leading-[14px] font-medium text-secondary">
                            {action.badge}
                          </span>
                        )}
                        {action.shortcut && <Kbd>{action.shortcut}</Kbd>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          ) : (
            <p className="px-12 py-24 text-center text-body-small text-secondary">
              No matching commands found.
            </p>
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex items-center justify-between border-t border-line bg-canvas px-14 py-8 text-[11px] text-secondary">
          <div className="flex items-center gap-12">
            <span className="flex items-center gap-4">
              <Kbd>↑↓</Kbd> Navigate
            </span>
            <span className="flex items-center gap-4">
              <Kbd>↵</Kbd> Run
            </span>
          </div>
          <div className="flex items-center gap-10">
            <span className="flex items-center gap-4">
              <Kbd>⌘B</Kbd> Sidebar
            </span>
            <span className="flex items-center gap-4">
              <Kbd>⌘J</Kbd> Assistant
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
