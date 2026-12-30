import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  Inbox,
  LayoutGrid,
  LogOut,
  Moon,
  Palette,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Shield,
  Sparkles,
  Sun,
  Terminal,
  User,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  clearSessionClientStorage,
  invalidateAuthStatus,
  UserAvatar,
  useUserProfile,
} from "@/features/auth";
import { getInitials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { post } from "../api/client";
import { executeThemeToggle } from "./theme";

export interface CompactTopBarProps {
  toggleButtonRef?: React.Ref<HTMLButtonElement>;
  dockOpen: boolean;
  onToggleDock: () => void;
  onOpenSearch: () => void;
  userEmail?: string | null;
  userName?: string | null;
  userRole?: string | null;
  activeTeamName?: string | null;
  pendingRequestsCount?: number;
  schemaPanelOpen?: boolean;
  assistantOpen?: boolean;
  onToggleAssistant?: () => void;
  centerContent?: React.ReactNode;
  rightExtra?: React.ReactNode;
}

const iconButton =
  "inline-flex size-28 shrink-0 items-center justify-center rounded-md border border-transparent text-secondary outline-none transition-colors duration-150 hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus";

export function CompactTopBar({
  toggleButtonRef,
  dockOpen,
  onToggleDock,
  onOpenSearch,
  userEmail,
  userName,
  userRole,
  activeTeamName,
  pendingRequestsCount = 0,
  schemaPanelOpen = false,
  assistantOpen = false,
  onToggleAssistant,
  centerContent,
  rightExtra,
}: CompactTopBarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [profile] = useUserProfile(userEmail ?? undefined);
  const [isDark, setIsDark] = useState(false);

  const isWorkbook = location.pathname.startsWith("/databases/workbook");
  const isSettings =
    location.pathname === "/settings" || location.pathname.startsWith("/settings/");

  const initials = getInitials(userName, userEmail);

  useEffect(() => {
    const savedTheme = localStorage.getItem("tester_theme");
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const shouldBeDark = savedTheme === "dark" || (!savedTheme && prefersDark);
    setIsDark(shouldBeDark);
    document.documentElement.classList.toggle("dark", shouldBeDark);
  }, []);

  const toggleTheme = () => {
    executeThemeToggle(!isDark, setIsDark);
  };

  return (
    <header className="sticky top-0 z-40 flex h-40 w-full items-center justify-between border-b border-line bg-canvas px-12">
      {/* Brand & Global Search */}
      <div className="flex min-w-0 items-center gap-8">
        <button
          type="button"
          onClick={() => void navigate({ to: "/workspace" })}
          className="inline-flex h-28 shrink-0 items-center rounded-md px-6 text-label-strong text-primary outline-none hover:bg-subtle transition-colors focus-visible:outline-2 focus-visible:outline-line-focus"
          aria-label="harsha home"
          title="harsha"
        >
          harsha
        </button>

        {centerContent && (
          <>
            <span aria-hidden="true" className="mx-2 h-16 w-px bg-line" />
            <div className="flex min-w-0 items-center">{centerContent}</div>
          </>
        )}
      </div>

      {/* Right Controls & Account Menu */}
      <div className="flex shrink-0 items-center gap-4">
        {rightExtra && <div className="flex items-center gap-6 mr-6">{rightExtra}</div>}

        {/* Command Search Trigger */}
        <button
          type="button"
          onClick={onOpenSearch}
          className={cn(iconButton, "border-transparent")}
          aria-label="Search"
          title="Search (Ctrl/Command+K)"
        >
          <Search aria-hidden="true" className="size-16" />
        </button>

        {/* Navigation Sidebar Pin/Collapse Toggle */}
        <button
          ref={toggleButtonRef}
          type="button"
          onClick={onToggleDock}
          className={cn(
            iconButton,
            dockOpen ? "border-line bg-subtle text-primary" : "border-transparent",
          )}
          aria-label={dockOpen ? "Unpin navigation panel" : "Pin navigation panel"}
          title={dockOpen ? "Unpin navigation panel (Ctrl+B)" : "Pin navigation panel (Ctrl+B)"}
          aria-pressed={dockOpen}
        >
          <PanelLeft aria-hidden="true" className="size-16" />
        </button>

        {/* Workbook Explorer Schema Toggle (contextual to Workbook route only) */}
        {isWorkbook && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event("tester:toggle-schema-panel"))}
            className={cn(
              iconButton,
              schemaPanelOpen ? "border-line bg-subtle text-primary" : "border-transparent",
            )}
            aria-label="Toggle workbook explorer"
            title="Toggle workbook explorer"
            aria-pressed={schemaPanelOpen}
          >
            <PanelRight aria-hidden="true" className="size-16" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleAssistant}
          className={cn(
            iconButton,
            assistantOpen ? "border-line bg-subtle text-primary" : "border-transparent",
          )}
          aria-label={assistantOpen ? "Close assistant" : "Open assistant"}
          title={assistantOpen ? "Close assistant (Ctrl+J)" : "Open assistant (Ctrl+J)"}
          aria-pressed={assistantOpen}
        >
          <Sparkles aria-hidden="true" className="size-16" />
        </button>

        {/* Theme Toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          className={iconButton}
          aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
          title={isDark ? "Switch to light mode" : "Switch to dark mode"}
        >
          {isDark ? (
            <Sun aria-hidden="true" className="size-16" />
          ) : (
            <Moon aria-hidden="true" className="size-16" />
          )}
        </button>

        {/* Settings Shortcut */}
        <button
          type="button"
          onClick={() => void navigate({ to: "/settings" })}
          className={cn(
            iconButton,
            isSettings ? "border-line bg-subtle text-primary" : "border-transparent",
          )}
          aria-label="Settings"
          title="Settings"
          aria-current={isSettings ? "page" : undefined}
        >
          <Settings aria-hidden="true" className="size-16" />
        </button>

        <span aria-hidden="true" className="mx-2 h-16 w-px bg-line/80" />

        {/* shadcn Dropdown Menu for User Account */}
        <DropdownMenu>
          <DropdownMenuTrigger
            className="inline-flex size-28 shrink-0 items-center justify-center rounded-full p-2 outline-none ring-offset-canvas transition-[box-shadow] hover:ring-2 hover:ring-line focus-visible:outline-2 focus-visible:outline-line-focus"
            aria-label="Account menu"
            title={userName || userEmail || "Account menu"}
          >
            <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-subtle">
              <UserAvatar
                profile={profile}
                initials={initials}
                size={24}
                className="h-full w-full object-cover"
              />
            </div>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-240 p-4 shadow-lg">
            <DropdownMenuLabel className="px-8 py-6 font-normal">
              <div className="flex flex-col gap-2">
                <p className="truncate text-label-strong text-primary">{userName || "Account"}</p>
                <p className="truncate text-caption text-secondary">{userEmail}</p>
                {activeTeamName && (
                  <div className="mt-2 flex items-center gap-6">
                    <span className="flex size-16 items-center justify-center rounded-control bg-subtle text-eyebrow font-semibold text-primary">
                      {activeTeamName[0]?.toUpperCase() || "T"}
                    </span>
                    <span className="truncate text-caption font-medium text-secondary">
                      {activeTeamName}
                    </span>
                  </div>
                )}
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />

            {pendingRequestsCount > 0 && (
              <>
                <DropdownMenuItem
                  onClick={() => void navigate({ to: "/workspace" })}
                  className="flex items-center justify-between"
                >
                  <span className="flex items-center gap-8">
                    <Inbox className="size-14 text-primary" />
                    <span>Pending Requests</span>
                  </span>
                  <span className="rounded-full pastel-pill-cyan px-7 py-1 text-eyebrow font-semibold tabular-nums">
                    {pendingRequestsCount}
                  </span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}

            <DropdownMenuItem onClick={() => void navigate({ to: "/settings" })}>
              <Settings className="mr-8 size-14 text-secondary" />
              <span>Settings</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => void navigate({ to: "/settings", search: { tab: "profile" } })}
            >
              <User className="mr-8 size-14 text-secondary" />
              <span>My Account</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void navigate({ to: "/workspace" })}>
              <LayoutGrid className="mr-8 size-14 text-secondary" />
              <span>Workspace</span>
            </DropdownMenuItem>
            {userRole === "admin" && (
              <DropdownMenuItem onClick={() => void navigate({ to: "/admin" })}>
                <Shield className="mr-8 size-14 text-secondary" />
                <span>Admin Dashboard</span>
              </DropdownMenuItem>
            )}
            {userRole === "admin" && (
              <DropdownMenuItem
                onClick={() => void navigate({ to: "/admin", search: { tab: "mcp" } })}
              >
                <Terminal className="mr-8 size-14 text-secondary" />
                <span>MCP Tools</span>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => void navigate({ to: "/design" })}>
              <Palette className="mr-8 size-14 text-secondary" />
              <span>Design Gallery</span>
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            <DropdownMenuItem
              className="text-line-error hover:bg-line-error/10 hover:text-line-error focus:bg-line-error/10 focus:text-line-error"
              onClick={() => {
                void post("/api/auth/sign-out").finally(() => {
                  clearSessionClientStorage();
                  invalidateAuthStatus();
                  void navigate({ to: "/sign-in" });
                });
              }}
            >
              <LogOut className="mr-8 size-14" />
              <span>Sign Out</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
