import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  BookOpen,
  Clock,
  Code2,
  Download,
  FileCode2,
  Gauge,
  Inbox,
  LayoutGrid,
  LogOut,
  Mail,
  Pin,
  PinOff,
  Route,
  Send,
  Shield,
  TableProperties,
  Terminal,
  User,
  Users,
  Wrench,
} from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTeamSwitcher,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  clearSessionClientStorage,
  invalidateAuthStatus,
  UserAvatar,
  useUserProfile,
} from "@/features/auth";
import { getInitials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { post } from "../api/client";

export interface LeftDockProps {
  open: boolean;
  onClose: () => void;
  isPinned: boolean;
  onTogglePin: () => void;
  dockRef?: RefObject<HTMLElement | null>;
  activeTeamName?: string | null;
  activeTeamId?: string | null;
  activeTeamRole?: string | null;
  userName?: string | null;
  userEmail?: string | null;
  isPlatformAdmin?: boolean;
  capabilities?: string[];
  pendingRequestsCount?: number;
  tunnelReviewsCount?: number;
}

export function LeftDock({
  open,
  onClose,
  isPinned,
  onTogglePin,
  dockRef,
  activeTeamName,
  activeTeamId,
  activeTeamRole,
  userName,
  userEmail,
  isPlatformAdmin = false,
  capabilities,
  pendingRequestsCount = 0,
  tunnelReviewsCount = 0,
}: LeftDockProps) {
  const hasCap = (key: string) => !capabilities || capabilities.includes(key);
  const showDatabases = hasCap("workbook") || hasCap("tables") || hasCap("notebooks");
  const showApiAndLoad =
    hasCap("api_client") ||
    hasCap("loadtest") ||
    hasCap("scheduler") ||
    hasCap("tools") ||
    hasCap("ide") ||
    hasCap("email_templates");
  const showNetwork = hasCap("tunnels");
  const navigate = useNavigate();
  const location = useLocation();
  const currentPath = location.pathname;
  const [profile] = useUserProfile(userEmail);

  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isDesktopExpanded = isPinned || isHovered || isFocused;
  const isExpanded = open || isDesktopExpanded;

  const handleMouseEnter = () => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
    setIsHovered(true);
  };

  const handleMouseLeave = () => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
    }
    hoverTimeoutRef.current = setTimeout(() => {
      setIsHovered(false);
    }, 140);
  };

  const handleFocus = () => {
    setIsFocused(true);
  };

  const handleBlur = (e: React.FocusEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsFocused(false);
    }
  };

  const canReviewJoinRequests =
    pendingRequestsCount > 0 && (activeTeamRole === "owner" || isPlatformAdmin);

  const isMcpActive =
    currentPath === "/admin" &&
    typeof location.search === "object" &&
    (location.search as Record<string, unknown>)?.tab === "mcp";

  const workspaceSearch = activeTeamId ? { team: activeTeamId } : undefined;

  const go = (to: string, search?: Record<string, string>) => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      onClose();
    }
    void navigate({ to, search });
  };

  const initials = getInitials(userName, userEmail);

  return (
    <SidebarProvider value={{ isExpanded }}>
      {/* Mobile backdrop */}
      <div
        className={cn(
          "fixed inset-0 top-40 z-20 bg-black/30 backdrop-blur-xs transition-opacity duration-200 ease-in-out md:hidden",
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        ref={dockRef}
        tabIndex={-1}
        aria-label="Sidebar navigation"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
        className={cn(
          "flex flex-col bg-canvas outline-none overflow-x-hidden",
          // Mobile: drawer sliding over
          "fixed inset-y-0 left-0 top-40 z-50 md:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full md:translate-x-0",
          // Desktop: absolute in parent layout, floating overlay with shadow when hovered
          "md:absolute md:top-0 md:bottom-0 md:left-0",
          isDesktopExpanded && !isPinned ? "md:z-50" : "md:z-30",
          // Silky smooth spring deceleration easing on entry AND exit
          "transition-[width,box-shadow,transform] duration-280 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)]",
          "border-r border-line",
          !isPinned && isDesktopExpanded
            ? "shadow-[6px_0_24px_-4px_rgba(0,0,0,0.14),2px_0_6px_-1px_rgba(0,0,0,0.08)] ring-1 ring-line/60"
            : "shadow-none",
        )}
        style={{
          width: isDesktopExpanded ? 252 : 56,
        }}
      >
        <div className="flex h-full w-full flex-col px-10 py-12 overflow-hidden">
          <SidebarContent>
            {/* Team Section */}
            <SidebarGroup>
              <div
                className={cn(
                  "flex items-center justify-between transition-all duration-200 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)]",
                  isExpanded ? "mb-4 px-2" : "h-0 opacity-0 overflow-hidden mb-0",
                )}
              >
                <SidebarGroupLabel className="px-0 my-0">Team</SidebarGroupLabel>
                <button
                  type="button"
                  onClick={onTogglePin}
                  className={cn(
                    "hidden md:inline-flex size-20 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary transition-all duration-200 outline-none focus-visible:outline-2 focus-visible:outline-line-focus",
                    isExpanded ? "opacity-100 scale-100" : "opacity-0 scale-75 pointer-events-none",
                  )}
                  title={isPinned ? "Unpin sidebar (Ctrl+B)" : "Pin sidebar open (Ctrl+B)"}
                  aria-label={isPinned ? "Unpin sidebar" : "Pin sidebar open"}
                >
                  {isPinned ? (
                    <PinOff className="size-13 text-secondary" />
                  ) : (
                    <Pin className="size-13 text-secondary" />
                  )}
                </button>
              </div>
              <SidebarTeamSwitcher
                teamName={activeTeamName || (isPlatformAdmin ? "Platform (Solo)" : undefined)}
                teamRole={activeTeamRole || (isPlatformAdmin ? "Solo Admin" : undefined)}
                onClick={() => go("/teams")}
              />
            </SidebarGroup>

            <SidebarSeparator />

            {/* Main Menu Section */}
            <SidebarGroup>
              <SidebarGroupLabel className="px-0">Menu</SidebarGroupLabel>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={currentPath === "/workspace"}
                    icon={<LayoutGrid className="size-16" />}
                    onClick={() =>
                      go(activeTeamId || isPlatformAdmin ? "/workspace" : "/teams", workspaceSearch)
                    }
                  >
                    Workspace
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={currentPath === "/account"}
                    icon={<User className="size-16" />}
                    onClick={() => go("/account")}
                  >
                    Profile
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={currentPath === "/teams" || currentPath.startsWith("/teams/")}
                    icon={<Users className="size-16" />}
                    onClick={() => go(activeTeamId ? "/teams" : "/teams/pending")}
                  >
                    Teams
                  </SidebarMenuButton>
                </SidebarMenuItem>
                {canReviewJoinRequests && (
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      isActive={currentPath === "/workspace"}
                      icon={<Inbox className="size-16" />}
                      badge={pendingRequestsCount}
                      onClick={() => go("/workspace", workspaceSearch)}
                    >
                      Join requests
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
              </SidebarMenu>
            </SidebarGroup>

            <SidebarSeparator />

            {/* Databases Section */}
            {showDatabases && (
              <>
                <SidebarGroup>
                  <SidebarGroupLabel className="px-0">Databases</SidebarGroupLabel>
                  <SidebarMenu>
                    {hasCap("workbook") && (
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          isActive={currentPath === "/databases/workbook"}
                          icon={<BookOpen className="size-16" />}
                          onClick={() => go("/databases/workbook", workspaceSearch)}
                        >
                          Workbook
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )}
                    {hasCap("tables") && (
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          isActive={currentPath === "/databases/tables"}
                          icon={<TableProperties className="size-16" />}
                          onClick={() => go("/databases/tables", workspaceSearch)}
                        >
                          Tables
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )}
                    {hasCap("notebooks") && (
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          isActive={
                            currentPath === "/notebooks" || currentPath.startsWith("/notebooks/")
                          }
                          icon={<FileCode2 className="size-16" />}
                          onClick={() => go("/notebooks", workspaceSearch)}
                        >
                          Notebooks
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )}
                  </SidebarMenu>
                </SidebarGroup>
                <SidebarSeparator />
              </>
            )}

            {/* API & Load Testing Section */}
            {showApiAndLoad && (
              <>
                <SidebarGroup>
                  <SidebarGroupLabel className="px-0">API & Load</SidebarGroupLabel>
                  <SidebarMenu>
                    {hasCap("api_client") && (
                      <SidebarMenuItem>
                        <Tooltip className="w-full">
                          <TooltipTrigger
                            render={
                              <SidebarMenuButton
                                isActive={
                                  currentPath === "/api-client" ||
                                  currentPath.startsWith("/api-client/")
                                }
                                icon={<Send className="size-16" />}
                                onClick={() => go("/api-client", workspaceSearch)}
                                title=""
                              >
                                API Client
                              </SidebarMenuButton>
                            }
                          />
                          <TooltipContent side="right">
                            <p>API Client</p>
                          </TooltipContent>
                        </Tooltip>
                      </SidebarMenuItem>
                    )}
                    {hasCap("loadtest") && (
                      <SidebarMenuItem>
                        <Tooltip className="w-full">
                          <TooltipTrigger
                            render={
                              <SidebarMenuButton
                                isActive={currentPath === "/load-testing"}
                                icon={<Gauge className="size-16" />}
                                onClick={() => go("/load-testing", workspaceSearch)}
                                title=""
                              >
                                Load Testing
                              </SidebarMenuButton>
                            }
                          />
                          <TooltipContent side="right">
                            <p>Load Testing</p>
                          </TooltipContent>
                        </Tooltip>
                      </SidebarMenuItem>
                    )}
                    {hasCap("scheduler") && (
                      <SidebarMenuItem>
                        <Tooltip className="w-full">
                          <TooltipTrigger
                            render={
                              <SidebarMenuButton
                                isActive={
                                  currentPath === "/schedules" ||
                                  currentPath.startsWith("/schedules/")
                                }
                                icon={<Clock className="size-16" />}
                                onClick={() => go("/schedules", workspaceSearch)}
                                title=""
                              >
                                Schedules
                              </SidebarMenuButton>
                            }
                          />
                          <TooltipContent side="right">
                            <p>Schedules</p>
                          </TooltipContent>
                        </Tooltip>
                      </SidebarMenuItem>
                    )}
                    {hasCap("tools") && (
                      <SidebarMenuItem>
                        <Tooltip className="w-full">
                          <TooltipTrigger
                            render={
                              <SidebarMenuButton
                                isActive={
                                  currentPath === "/tools" || currentPath.startsWith("/tools/")
                                }
                                icon={<Wrench className="size-16" />}
                                onClick={() => go("/tools", workspaceSearch)}
                                title=""
                              >
                                Tools Gallery
                              </SidebarMenuButton>
                            }
                          />
                          <TooltipContent side="right">
                            <p>Tools Gallery</p>
                          </TooltipContent>
                        </Tooltip>
                      </SidebarMenuItem>
                    )}
                    {hasCap("ide") && (
                      <SidebarMenuItem>
                        <Tooltip className="w-full">
                          <TooltipTrigger
                            render={
                              <SidebarMenuButton
                                isActive={currentPath === "/ide" || currentPath.startsWith("/ide/")}
                                icon={<Code2 className="size-16" />}
                                onClick={() => go("/ide", workspaceSearch)}
                                title=""
                              >
                                Code IDE
                              </SidebarMenuButton>
                            }
                          />
                          <TooltipContent side="right">
                            <p>Code IDE</p>
                          </TooltipContent>
                        </Tooltip>
                      </SidebarMenuItem>
                    )}
                    {hasCap("email_templates") && (
                      <SidebarMenuItem>
                        <Tooltip className="w-full">
                          <TooltipTrigger
                            render={
                              <SidebarMenuButton
                                isActive={
                                  currentPath === "/email-builder" ||
                                  currentPath.startsWith("/email-builder/")
                                }
                                icon={<Mail className="size-16" />}
                                onClick={() => go("/email-builder", workspaceSearch)}
                                title=""
                              >
                                Email Builder
                              </SidebarMenuButton>
                            }
                          />
                          <TooltipContent side="right">
                            <p>Email Builder</p>
                          </TooltipContent>
                        </Tooltip>
                      </SidebarMenuItem>
                    )}
                  </SidebarMenu>
                </SidebarGroup>
                <SidebarSeparator />
              </>
            )}

            {/* Network Section */}
            <SidebarGroup>
              <SidebarGroupLabel className="px-0">Network</SidebarGroupLabel>
              <SidebarMenu>
                {showNetwork && (
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      isActive={currentPath === "/tunnels"}
                      icon={<Route className="size-16" />}
                      badge={tunnelReviewsCount > 0 ? tunnelReviewsCount : undefined}
                      onClick={() =>
                        go(
                          "/tunnels",
                          tunnelReviewsCount > 0
                            ? { ...(workspaceSearch ?? {}), tab: "requests" }
                            : workspaceSearch,
                        )
                      }
                    >
                      Tunnels
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={currentPath === "/downloads"}
                    icon={<Download className="size-16" />}
                    onClick={() => go("/downloads", workspaceSearch)}
                  >
                    Downloads
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroup>

            {/* Platform Admin Section */}
            {isPlatformAdmin && (
              <>
                <SidebarSeparator />
                <SidebarGroup>
                  <SidebarGroupLabel className="px-0">Platform</SidebarGroupLabel>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        isActive={currentPath === "/admin" && !isMcpActive}
                        icon={<Shield className="size-16" />}
                        onClick={() => go("/admin", workspaceSearch)}
                      >
                        Admin
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        isActive={currentPath === "/admin" && isMcpActive}
                        icon={<Terminal className="size-16" />}
                        onClick={() => go("/admin", { ...(workspaceSearch ?? {}), tab: "mcp" })}
                      >
                        MCP Tools
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarGroup>
              </>
            )}
          </SidebarContent>

          {/* Footer Section */}
          <SidebarFooter>
            <div className="flex w-full flex-col gap-6">
              {/* Profile button */}
              <button
                type="button"
                onClick={() => go("/account")}
                title={`${userName || "Signed in"} (${userEmail || ""})`}
                aria-label="My account"
                className={cn(
                  "group flex w-full items-center rounded-control transition-all duration-280 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] outline-none hover:bg-subtle",
                  isExpanded ? "h-44 px-8 gap-10 justify-start" : "h-36 justify-center p-0",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
                )}
              >
                <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-subtle group-hover:border-line-focus transition-colors">
                  <UserAvatar
                    profile={profile}
                    initials={initials}
                    size={28}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div
                  className={cn(
                    "text-left whitespace-nowrap overflow-hidden flex flex-col justify-center transition-all duration-200 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)]",
                    isExpanded
                      ? "min-w-0 flex-1 opacity-100 max-w-160 translate-x-0"
                      : "w-0 max-w-0 opacity-0 -translate-x-2 pointer-events-none",
                  )}
                >
                  <p className="truncate text-label-strong text-primary leading-tight">
                    {userName || "Signed in"}
                  </p>
                  <p className="truncate text-caption text-secondary leading-tight mt-2">
                    {userEmail}
                  </p>
                </div>
              </button>

              {/* Sign out button */}
              <div
                className={cn(
                  "overflow-hidden transition-all duration-200 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)]",
                  isExpanded
                    ? "max-h-36 opacity-100 translate-y-0"
                    : "max-h-0 opacity-0 -translate-y-2 pointer-events-none",
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    void post("/api/auth/sign-out").finally(() => {
                      clearSessionClientStorage();
                      invalidateAuthStatus();
                      void navigate({ to: "/sign-in" });
                    });
                  }}
                  className="flex w-full h-32 items-center gap-8 rounded-control px-8 text-left text-caption text-secondary transition-colors hover:bg-line-error/10 hover:text-line-error outline-none focus-visible:outline-2 focus-visible:outline-line-focus"
                >
                  <LogOut className="size-14" />
                  <span>Sign out</span>
                </button>
              </div>
            </div>
          </SidebarFooter>
        </div>
      </aside>
    </SidebarProvider>
  );
}
