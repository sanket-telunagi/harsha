import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { FormMessage } from "ui";
import { useServerChanges } from "@/api/live-sync";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AppLayout } from "@/shell/app-layout";
import {
  errorText,
  type Tunnel,
  type TunnelsResponse,
  tunnelsApi,
  type UserTargetsResponse,
} from "./api";
import { ManagePanel } from "./manage-panel";
import { RequestsPanel } from "./requests-panel";
import { RoutingTable } from "./routing-table";
import { TargetEditor } from "./target-editor";
import { TargetsPanel } from "./targets-panel";
import { TunnelWizard } from "./tunnel-wizard";

type TabKey = "routing" | "targets" | "requests" | "manage";

function parseTab(value: unknown): TabKey {
  if (value === "targets" || value === "requests" || value === "manage") return value;
  return "routing";
}

export function TunnelsScreen() {
  const navigate = useNavigate();
  const { team: teamId, tab } = useSearch({ strict: false }) as { team?: string; tab?: string };
  const [targets, setTargets] = useState<UserTargetsResponse | null>(null);
  const [managed, setManaged] = useState<TunnelsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [targetDialogTunnel, setTargetDialogTunnel] = useState<Tunnel | null>(null);
  const [selectedManageTunnelId, setSelectedManageTunnelId] = useState<string | null>(null);

  const loadTargets = useCallback(() => {
    tunnelsApi
      .userTargets()
      .then(setTargets)
      .catch((err: unknown) => setError(errorText(err, "Could not load targets.")));
  }, []);

  const loadManaged = useCallback(() => {
    tunnelsApi
      .list()
      .then(setManaged)
      .catch((err: unknown) => setError(errorText(err, "Could not load tunnels.")));
  }, []);

  const reload = useCallback(() => {
    loadTargets();
    loadManaged();
  }, [loadTargets, loadManaged]);

  useEffect(reload, [reload]);
  useServerChanges(["tunnels"], reload);

  const canManage =
    managed !== null && (managed.canCreatePlatform || managed.ownedTeamIds.length > 0);
  const activeTab = parseTab(tab);
  const pendingReviews = targets?.pendingReviews ?? 0;

  useEffect(() => {
    if (activeTab !== "manage") return;
    const timer = window.setInterval(loadManaged, 10_000);
    return () => window.clearInterval(timer);
  }, [activeTab, loadManaged]);

  const selectTab = (value: string) => {
    const next = parseTab(value);
    void navigate({
      to: "/tunnels",
      search: {
        ...(teamId ? { team: teamId } : {}),
        ...(next !== "routing" ? { tab: next } : {}),
      },
    });
  };

  const handleManageTunnel = (tunnel: Tunnel) => {
    setSelectedManageTunnelId(tunnel.id);
    selectTab("manage");
  };

  const fallbackManaged: TunnelsResponse = {
    tunnels: [],
    teams: [],
    ownedTeamIds: [],
    canCreatePlatform: true,
  };

  const currentManaged = managed ?? fallbackManaged;

  return (
    <AppLayout activeTeamId={teamId} wide>
      <div className="flex min-w-0 w-full flex-col gap-12 font-sans text-body text-primary antialiased">
        <header className="flex items-center justify-between gap-12">
          <div className="min-w-0">
            <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-secondary">
              Network <span className="px-3 text-cyan-600">/</span> Tunnels & Routing
            </p>
            <h1 className="mt-2 text-xl font-semibold tracking-tight text-primary">Tunnels</h1>
          </div>
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" className="size-14" /> Add tunnel
          </Button>
        </header>

        {error && <FormMessage>{error}</FormMessage>}

        {/* Tab Navigation - Always visible */}
        <Tabs value={activeTab} onValueChange={selectTab} className="w-full">
          <TabsList variant="line" className="gap-16">
            <TabsTrigger value="routing" className="gap-8">
              <span>Routing & Topology</span>
              {currentManaged.tunnels.length > 0 && (
                <span className="inline-flex items-center justify-center rounded-full pastel-pill-cyan px-7 py-0.5 font-mono text-[10px] font-medium shadow-2xs">
                  {currentManaged.tunnels.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="targets">My Targets</TabsTrigger>
            <TabsTrigger value="requests" className="gap-8">
              <span>Requests</span>
              {pendingReviews > 0 && (
                <span className="inline-flex items-center justify-center rounded-full pastel-pill-lavender px-7 py-0.5 font-mono text-[10px] font-medium shadow-2xs">
                  {pendingReviews}
                </span>
              )}
            </TabsTrigger>
            {canManage && <TabsTrigger value="manage">Manage</TabsTrigger>}
          </TabsList>
        </Tabs>

        {/* Content Panels */}
        {activeTab === "routing" && (
          <RoutingTable
            data={currentManaged}
            onChanged={reload}
            onAddTunnel={() => setCreating(true)}
            onManageTunnel={handleManageTunnel}
            onAddTarget={(tunnel) => setTargetDialogTunnel(tunnel)}
          />
        )}
        {activeTab === "targets" && (
          <TargetsPanel targets={targets?.targets ?? []} onChanged={loadTargets} />
        )}
        {activeTab === "requests" && <RequestsPanel onChanged={reload} />}
        {activeTab === "manage" && managed && (
          <ManagePanel
            data={managed}
            onChanged={reload}
            selectedTunnelId={selectedManageTunnelId}
          />
        )}

        {/* Global Add Tunnel Modal */}
        {creating && (
          <TunnelWizard
            teams={currentManaged.teams}
            ownedTeamIds={currentManaged.ownedTeamIds}
            canCreatePlatform={currentManaged.canCreatePlatform}
            onClose={() => setCreating(false)}
            onCreated={(tunnel) => {
              setCreating(false);
              reload();
              handleManageTunnel(tunnel);
            }}
          />
        )}

        {/* Global Target Editor Modal */}
        {targetDialogTunnel && managed && (
          <TargetEditor
            tunnel={targetDialogTunnel}
            target={null}
            isAdmin={managed.canCreatePlatform}
            onClose={() => setTargetDialogTunnel(null)}
            onSaved={() => {
              setTargetDialogTunnel(null);
              reload();
            }}
          />
        )}
      </div>
    </AppLayout>
  );
}
