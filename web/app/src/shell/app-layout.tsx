import { useNavigate } from "@tanstack/react-router";
import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import {
  fetchAuthStatus,
  guardRedirect,
  invalidateAuthStatus,
  type TeamInfo,
  type TeamJoinRequestsResponse,
} from "@/features/auth";
import { get } from "../api/client";
import { useServerSyncEvents } from "../api/live-sync";
import { CommandPalette } from "./command-palette";
import { CompactTopBar } from "./compact-top-bar";
import { LeftDock } from "./left-dock";

const AssistantDock = lazy(() =>
  import("../features/ai/assistant-dock").then((m) => ({ default: m.AssistantDock })),
);

const AI_LAYOUT_KEY = "tester_ai_panel_layout";

function readAiLayout(): [number, number] {
  try {
    const raw = localStorage.getItem(AI_LAYOUT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length === 2) {
        const main = Number(parsed[0]);
        const assistant = Number(parsed[1]);
        if (main >= 38 && assistant >= 18 && assistant <= 52) return [main, assistant];
      }
    }
  } catch {
    // ignore corrupt layout
  }
  return [72, 28];
}

export interface WorkspaceShellUserData {
  email: string;
  fullName: string;
  platformRole: "admin" | "member";
  team: TeamInfo | null;
  capabilities?: string[];
}

export interface WorkspaceShellContextValue {
  userData: WorkspaceShellUserData | null;
  pendingRequestsCount: number;
  tunnelReviewsCount: number;
  hasCap: (cap: string) => boolean;
  openSearch: () => void;
  openAssistant: () => void;
  refreshShell: () => void;
}

const WorkspaceShellContext = createContext<WorkspaceShellContextValue | null>(null);

export function useWorkspaceShell(): WorkspaceShellContextValue | null {
  return useContext(WorkspaceShellContext);
}

export interface AppLayoutProps {
  children: ReactNode;
  activeTeamId?: string | null;
  /** Use full main width (e.g. workbook explorer) */
  wide?: boolean;
  /** No main padding; content fills the area below the top bar */
  flush?: boolean;
  topBarCenter?: ReactNode;
  topBarRight?: ReactNode;
}

export function AppLayout({
  children,
  activeTeamId,
  wide = false,
  flush = false,
  topBarCenter,
  topBarRight,
}: AppLayoutProps) {
  useServerSyncEvents();
  const navigate = useNavigate();

  const [dockPinned, setDockPinned] = useState(() => {
    return localStorage.getItem("tester_dock_pinned") === "true";
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [userData, setUserData] = useState<{
    email: string;
    fullName: string;
    platformRole: "admin" | "member";
    team: TeamInfo | null;
    capabilities?: string[];
  } | null>(null);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [tunnelReviewsCount, setTunnelReviewsCount] = useState(0);
  const [schemaPanelOpen, setSchemaPanelOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(() => {
    return localStorage.getItem("tester_ai_dock_open") === "true";
  });
  const [aiLayout, setAiLayout] = useState(readAiLayout);
  const [assistantDesktop, setAssistantDesktop] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 768px)").matches : true,
  );

  const dockRef = useRef<HTMLElement>(null);
  const toggleButtonRef = useRef<HTMLButtonElement>(null);

  const toggleDock = () => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setMobileOpen((prev) => !prev);
    } else {
      setDockPinned((prev) => {
        const next = !prev;
        localStorage.setItem("tester_dock_pinned", next ? "true" : "false");
        return next;
      });
    }
  };

  useEffect(() => {
    let checking = false;
    const verifySessionEpoch = () => {
      if (checking) return;
      checking = true;
      invalidateAuthStatus();
      void fetchAuthStatus(true)
        .then((status) => {
          const target = guardRedirect(status, window.location.pathname);
          if (target) {
            void navigate({ to: target.to, search: target.search, replace: true });
          }
        })
        .catch(() => {})
        .finally(() => {
          checking = false;
        });
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") verifySessionEpoch();
    };
    window.addEventListener("tester:auth-unauthorized", verifySessionEpoch);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("tester:auth-unauthorized", verifySessionEpoch);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [navigate]);

  useEffect(() => {
    const onSchemaPanel = (event: Event) => {
      const open = (event as CustomEvent<{ open: boolean }>).detail?.open;
      if (typeof open === "boolean") setSchemaPanelOpen(open);
    };
    window.addEventListener("tester:schema-panel-open", onSchemaPanel);
    return () => window.removeEventListener("tester:schema-panel-open", onSchemaPanel);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const onResize = () => setAssistantDesktop(mq.matches);
    mq.addEventListener("change", onResize);
    return () => mq.removeEventListener("change", onResize);
  }, []);

  useEffect(() => {
    const onAssistant = (event: Event) => {
      const open = (event as CustomEvent<{ open?: boolean }>).detail?.open;
      if (open === true) {
        setAssistantOpen(true);
        localStorage.setItem("tester_ai_dock_open", "true");
      }
    };
    window.addEventListener("tester:toggle-assistant", onAssistant);
    return () => window.removeEventListener("tester:toggle-assistant", onAssistant);
  }, []);

  const closeAssistant = useCallback(() => {
    setAssistantOpen(false);
    localStorage.setItem("tester_ai_dock_open", "false");
  }, []);

  const persistAiLayout = useCallback((layout: Record<string, number>) => {
    const main = layout["app-main"];
    const assistant = layout["app-assistant"];
    if (typeof main !== "number" || typeof assistant !== "number") return;
    const next: [number, number] = [main, assistant];
    setAiLayout(next);
    localStorage.setItem(AI_LAYOUT_KEY, JSON.stringify(next));
  }, []);

  // Escape key closing for mobile drawer
  useEffect(() => {
    if (!mobileOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileOpen]);

  // Keyboard shortcut listener for ⌘K (Search) and ⌘B (Dock toggle)
  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((prev) => !prev);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        toggleDock();
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "j") {
        event.preventDefault();
        setAssistantOpen((prev) => {
          const next = !prev;
          localStorage.setItem("tester_ai_dock_open", next ? "true" : "false");
          return next;
        });
      }
    }
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, []);

  // Load active user and team data (re-fetch when admin updates module capabilities)
  const loadMe = useCallback(() => {
    void get<{
      user: { email: string; fullName: string; platformRole: "admin" | "member" };
      team: TeamInfo | null;
      capabilities?: string[];
    }>("/api/auth/me")
      .then((me) => {
        setUserData({
          email: me.user.email,
          fullName: me.user.fullName,
          platformRole: me.user.platformRole,
          team: me.team,
          capabilities: me.capabilities,
        });

        // Load pending join requests count if owner or admin
        const targetTeamId = activeTeamId || me.team?.id;
        if (targetTeamId && (me.team?.role === "owner" || me.user.platformRole === "admin")) {
          void get<TeamJoinRequestsResponse>(`/api/teams/${targetTeamId}/join-requests`)
            .then((res) => {
              const pending = res.requests.filter((r) => r.status === "pending").length;
              setPendingRequestsCount(pending);
            })
            .catch(() => {});
        }

        void get<{ pendingReviews: number }>("/api/targets")
          .then((res) => setTunnelReviewsCount(res.pendingReviews))
          .catch(() => {});
      })
      .catch(() => {});
  }, [activeTeamId]);

  useEffect(() => {
    loadMe();
    const onCapabilitiesUpdated = () => loadMe();
    window.addEventListener("tester:capabilities-updated", onCapabilitiesUpdated);
    return () => window.removeEventListener("tester:capabilities-updated", onCapabilitiesUpdated);
  }, [loadMe]);

  const mainClass = flush
    ? "flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas"
    : `flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas ${wide ? "px-12 py-16 md:px-16" : "px-20 py-28 md:px-40"}`;
  const innerClass = flush
    ? "flex min-h-0 w-full flex-1 flex-col"
    : wide
      ? "w-full max-w-none"
      : "mx-auto w-full max-w-960";

  const hasCap = useCallback(
    (cap: string) => {
      if (!userData) return false;
      if (userData.platformRole === "admin") return true;
      if (!userData.capabilities) return true;
      return userData.capabilities.includes(cap);
    },
    [userData],
  );

  const openSearch = useCallback(() => setSearchOpen(true), []);
  const openAssistant = useCallback(() => {
    setAssistantOpen(true);
    localStorage.setItem("tester_ai_dock_open", "true");
  }, []);

  const shellContextValue = useMemo<WorkspaceShellContextValue>(
    () => ({
      userData,
      pendingRequestsCount,
      tunnelReviewsCount,
      hasCap,
      openSearch,
      openAssistant,
      refreshShell: loadMe,
    }),
    [userData, pendingRequestsCount, tunnelReviewsCount, hasCap, openSearch, openAssistant, loadMe],
  );

  const mainPane = (
    <main id="main-content" tabIndex={-1} className={mainClass}>
      <div className={innerClass}>
        <WorkspaceShellContext.Provider value={shellContextValue}>
          {children}
        </WorkspaceShellContext.Provider>
      </div>
    </main>
  );

  const assistantPane = (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center bg-canvas text-caption text-secondary">
          Loading assistant…
        </div>
      }
    >
      <AssistantDock onClose={closeAssistant} userLabel={userData?.fullName ?? userData?.email} />
    </Suspense>
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-8 focus:top-8 focus:z-[100] focus:rounded-md focus:bg-action focus:px-12 focus:py-6 focus:text-label focus:text-on-action focus:outline-2 focus:outline-offset-2 focus:outline-line-focus"
      >
        Skip to content
      </a>
      {/* Top Navigation Bar */}
      <CompactTopBar
        toggleButtonRef={toggleButtonRef}
        dockOpen={dockPinned || mobileOpen}
        onToggleDock={toggleDock}
        onOpenSearch={() => setSearchOpen(true)}
        userEmail={userData?.email}
        userName={userData?.fullName}
        userRole={userData?.platformRole}
        activeTeamName={userData?.team?.name}
        pendingRequestsCount={pendingRequestsCount}
        schemaPanelOpen={schemaPanelOpen}
        assistantOpen={assistantOpen}
        onToggleAssistant={() => {
          setAssistantOpen((prev) => {
            const next = !prev;
            localStorage.setItem("tester_ai_dock_open", next ? "true" : "false");
            return next;
          });
        }}
        centerContent={topBarCenter}
        rightExtra={topBarRight}
      />

      {/* Main body area with Left Dock + Content */}
      <div className="relative flex flex-1 overflow-hidden">
        {/* Desktop placeholder reserving layout width for the dock */}
        <div
          className="hidden md:block shrink-0 transition-[width] duration-200 ease-in-out"
          style={{ width: dockPinned ? 252 : 56 }}
          aria-hidden="true"
        />

        <LeftDock
          dockRef={dockRef}
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
          isPinned={dockPinned}
          onTogglePin={toggleDock}
          activeTeamName={userData?.team?.name}
          activeTeamId={activeTeamId || userData?.team?.id}
          activeTeamRole={userData?.team?.role}
          userName={userData?.fullName}
          userEmail={userData?.email}
          isPlatformAdmin={userData?.platformRole === "admin"}
          capabilities={userData?.capabilities}
          pendingRequestsCount={pendingRequestsCount}
          tunnelReviewsCount={tunnelReviewsCount}
        />

        <div className="relative flex min-h-0 min-w-0 flex-1">
          {assistantOpen ? (
            assistantDesktop ? (
              <ResizablePanelGroup
                id="app-assistant-layout"
                orientation="horizontal"
                className="h-full min-h-0 min-w-0 flex-1"
                defaultLayout={{ "app-main": aiLayout[0], "app-assistant": aiLayout[1] }}
                onLayoutChanged={persistAiLayout}
              >
                <ResizablePanel
                  id="app-main"
                  minSize="38%"
                  className="flex min-h-0 min-w-0 flex-col overflow-hidden"
                >
                  {mainPane}
                </ResizablePanel>
                <ResizableHandle withHandle />
                <ResizablePanel
                  id="app-assistant"
                  minSize="20%"
                  maxSize="52%"
                  className="flex min-h-0 min-w-0 flex-col overflow-hidden"
                >
                  <div className="panel-slide-in-right flex h-full min-h-0 w-full flex-col border-l border-line bg-canvas">
                    {assistantPane}
                  </div>
                </ResizablePanel>
              </ResizablePanelGroup>
            ) : (
              <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                {mainPane}
                <div className="panel-slide-in-right absolute inset-y-0 right-0 z-30 h-full w-full max-w-[min(100%,420px)] border-l border-line bg-canvas shadow-xl">
                  {assistantPane}
                </div>
              </div>
            )
          ) : (
            mainPane
          )}
        </div>
      </div>

      {/* Command Palette / Search Modal */}
      <CommandPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        isPlatformAdmin={userData?.platformRole === "admin"}
      />
    </div>
  );
}
