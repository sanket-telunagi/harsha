import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronsUpDown,
  Clock,
  GalleryVerticalEnd,
  KeyRound,
  Loader2,
  Plus,
  Search,
  User,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  AuthForm,
  AuthLayout,
  FormMessage,
  Note,
  Notice,
  PageIntro,
  PrimaryAction,
  TextAction,
  TextField,
} from "ui";
import { get, post } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { AppLayout } from "@/shell/app-layout";
import type {
  AvailableTeamRow,
  AvailableTeamsResponse,
  CreateTeamResponse,
  JoinRequestInfo,
  TeamInfo,
  TeamJoinRequestsResponse,
  TeamsListResponse,
} from "../api";
import { CreateTeamDialog } from "../components/create-team-dialog";
import { apiErrorState, formDataRecord } from "../form";
import { clearSessionClientStorage, fetchAuthStatus, invalidateAuthStatus } from "../status";

function extractInviteToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.searchParams.get("token")?.trim() ?? trimmed;
  } catch {
    const match = trimmed.match(/[?&]token=([^&#]+)/);
    return match?.[1] ? decodeURIComponent(match[1]) : trimmed;
  }
}

interface TeamHubProps {
  initialTab?: "my-teams" | "browse" | "requests";
  openCreateOnMount?: boolean;
}

function TeamHub({ initialTab, openCreateOnMount = false }: TeamHubProps) {
  const navigate = useNavigate();
  const [teams, setTeams] = useState<TeamInfo[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<string>("");
  const [availableTeams, setAvailableTeams] = useState<AvailableTeamRow[]>([]);
  const [myRequests, setMyRequests] = useState<JoinRequestInfo[]>([]);
  const [allowCreateTeam, setAllowCreateTeam] = useState(true);
  const [allowPersonalWorkbook, setAllowPersonalWorkbook] = useState(false);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);

  const [loading, setLoading] = useState(true);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"my-teams" | "browse" | "requests">(
    initialTab ?? "my-teams",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(openCreateOnMount);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteInput, setInviteInput] = useState("");
  const [acceptingInvite, setAcceptingInvite] = useState(false);

  const [requestingTeamId, setRequestingTeamId] = useState<string | null>(null);
  const [requestNote, setRequestNote] = useState("");
  const [submittingTeamId, setSubmittingTeamId] = useState<string | null>(null);
  const [formMessage, setFormMessage] = useState<string | null>(null);

  const loadAll = useCallback(async (query = "") => {
    const q = query.trim() ? `?search=${encodeURIComponent(query.trim())}` : "";
    const [teamsRes, availRes, reqRes, statusRes] = await Promise.allSettled([
      get<TeamsListResponse>("/api/teams"),
      get<AvailableTeamsResponse>(`/api/teams/available${q}`),
      get<TeamJoinRequestsResponse>("/api/teams/join-requests/mine"),
      fetchAuthStatus(),
    ]);

    let loadedTeams: TeamInfo[] = [];
    if (teamsRes.status === "fulfilled") {
      loadedTeams = teamsRes.value.teams;
      setTeams(loadedTeams);
      if (loadedTeams.length > 0 && loadedTeams[0]) {
        setSelectedTeamId((curr) =>
          curr && loadedTeams.some((t) => t.id === curr) ? curr : loadedTeams[0]!.id,
        );
      }
    }
    if (availRes.status === "fulfilled") {
      setAvailableTeams(availRes.value.teams);
    }
    if (reqRes.status === "fulfilled") {
      setMyRequests(reqRes.value.requests);
    }
    if (statusRes.status === "fulfilled") {
      setAllowCreateTeam(Boolean(statusRes.value.allowCreateTeam));
      setAllowPersonalWorkbook(Boolean(statusRes.value.allowPersonalWorkbook));
      const u = statusRes.value.user;
      setIsPlatformAdmin(Boolean(u && "platformRole" in u && u.platformRole === "admin"));
    }
    return loadedTeams;
  }, []);

  useEffect(() => {
    let active = true;
    void loadAll()
      .then((loadedTeams) => {
        if (!active) return;
        if (!initialTab) {
          setActiveTab(loadedTeams.length > 0 ? "my-teams" : "browse");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialTab, loadAll]);

  // Background poll when user has no teams yet so owner approval enters seamlessly
  useEffect(() => {
    if (loading || teams.length > 0) return;
    const interval = setInterval(() => {
      void get<TeamsListResponse>("/api/teams")
        .then(async (res) => {
          if (res.teams && res.teams.length > 0) {
            invalidateAuthStatus();
            await navigate({ to: "/workspace", search: { team: res.teams[0]?.id } });
          }
        })
        .catch(() => {});
      void loadAll(searchQuery);
    }, 4000);
    return () => clearInterval(interval);
  }, [loading, teams.length, loadAll, navigate, searchQuery]);

  const handleSelectTeam = (teamId: string) => {
    if (selectingId) return;
    setSelectingId(teamId);
    setFormMessage(null);
    void post<{ team: TeamInfo }>("/api/session/team", { teamId })
      .then(async (result) => {
        invalidateAuthStatus();
        await navigate({ to: "/workspace", search: { team: result.team.id } });
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage ?? "Could not enter team workspace.");
      })
      .finally(() => setSelectingId(null));
  };

  const handleDirectJoin = (team: AvailableTeamRow) => {
    if (submittingTeamId) return;
    setSubmittingTeamId(team.id);
    setFormMessage(null);
    void post<{ team: TeamInfo }>(`/api/teams/${team.id}/join`, {})
      .then(async (res) => {
        invalidateAuthStatus();
        toast.success(`Joined "${res.team.name}".`);
        await navigate({ to: "/workspace", search: { team: res.team.id } });
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage ?? "Could not join team.");
      })
      .finally(() => setSubmittingTeamId(null));
  };

  const handleSendRequest = (team: AvailableTeamRow) => {
    if (submittingTeamId) return;
    setSubmittingTeamId(team.id);
    setFormMessage(null);
    void post<{ request: JoinRequestInfo }>(`/api/teams/${team.id}/join-requests`, {
      message: requestNote.trim(),
    })
      .then(() => {
        toast.success(`Join request sent to "${team.name}".`);
        setRequestingTeamId(null);
        setRequestNote("");
        void loadAll(searchQuery);
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage ?? "Could not send join request.");
      })
      .finally(() => setSubmittingTeamId(null));
  };

  const handleAcceptInvite = (e: React.FormEvent) => {
    e.preventDefault();
    const token = extractInviteToken(inviteInput);
    if (!token || acceptingInvite) return;
    setAcceptingInvite(true);
    setFormMessage(null);
    void post<{ team: TeamInfo }>("/api/invitations/accept", { token })
      .then(async (res) => {
        invalidateAuthStatus();
        toast.success(`Joined "${res.team.name}".`);
        await post<{ team: TeamInfo }>("/api/session/team", { teamId: res.team.id });
        await navigate({ to: "/workspace", search: { team: res.team.id } });
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage ?? "Invalid or expired invite link.");
      })
      .finally(() => setAcceptingInvite(false));
  };

  const handleSearch = (val: string) => {
    setSearchQuery(val);
    void loadAll(val);
  };

  const pendingRequests = myRequests.filter((r) => r.status === "pending");
  const canCreate = allowCreateTeam || isPlatformAdmin;

  const tabs: { id: "my-teams" | "browse" | "requests"; label: string }[] = [
    ...(teams.length > 0 ? [{ id: "my-teams" as const, label: `Your teams (${teams.length})` }] : []),
    { id: "browse", label: "Browse teams" },
    {
      id: "requests",
      label: pendingRequests.length > 0 ? `My requests (${pendingRequests.length})` : "My requests",
    },
  ];

  const resolvedTab =
    activeTab === "my-teams" && teams.length === 0 ? "browse" : activeTab;

  return (
    <div className="flex min-h-svh flex-col items-center justify-center bg-canvas p-24 text-primary antialiased md:p-40">
      <div className="flex w-full max-w-[540px] flex-col gap-20">
        {/* Header */}
        <div className="flex flex-col items-center gap-8 text-center">
          <div className="flex size-36 items-center justify-center rounded-control border border-line bg-subtle text-primary">
            <GalleryVerticalEnd className="size-18" strokeWidth={1.75} />
          </div>
          <h1 className="text-[22px] font-bold tracking-[-0.015em] text-primary">
            {teams.length > 0 ? "Choose a team" : "Join or create a team"}
          </h1>
          <p className="text-body text-secondary max-w-[420px]">
            {teams.length > 0
              ? "Pick a workspace to continue, browse more teams, or start a new one."
              : "Teams keep your databases, tunnels, and API collections organized and private."}
          </p>
        </div>

        {/* Action bar: Create team + Join with invite + Continue without team */}
        <div className="flex flex-wrap items-center justify-center gap-8">
          {canCreate ? (
            <Button size="md" onClick={() => setCreateOpen(true)}>
              <Plus className="size-15" />
              <span>Create team</span>
            </Button>
          ) : (
            <Badge variant="secondary" className="h-32 px-12 text-caption">
              Team creation is managed by your admin
            </Badge>
          )}
          <Button
            variant="outline"
            size="md"
            onClick={() => setInviteOpen((prev) => !prev)}
          >
            <KeyRound className="size-14" />
            <span>Join with invite</span>
          </Button>
          {(isPlatformAdmin || allowPersonalWorkbook) && (
            <Button
              variant="ghost"
              size="md"
              onClick={() => {
                invalidateAuthStatus();
                void navigate({
                  to: isPlatformAdmin ? "/admin" : "/databases/workbook",
                });
              }}
            >
              <User className="size-14" />
              <span>Continue without team</span>
            </Button>
          )}
        </div>

        {/* Inline invite code / link drawer */}
        {inviteOpen && (
          <form
            onSubmit={handleAcceptInvite}
            className="flex flex-col gap-8 rounded-control border border-line bg-subtle/40 p-12 sm:flex-row sm:items-center"
          >
            <Input
              value={inviteInput}
              onChange={(e) => setInviteInput(e.target.value)}
              placeholder="Paste invite link or token…"
              className="flex-1"
              autoFocus
              aria-label="Invite link or token"
            />
            <Button
              type="submit"
              size="sm"
              disabled={acceptingInvite || !inviteInput.trim()}
            >
              {acceptingInvite && <Loader2 className="size-13 animate-spin" />}
              <span>Join</span>
            </Button>
          </form>
        )}

        {formMessage && (
          <div
            role="alert"
            className="flex items-start gap-8 rounded-control border border-line-error/30 bg-line-error/10 px-12 py-10 text-caption text-line-error"
          >
            <AlertCircle className="mt-2 size-15 shrink-0" />
            <span>{formMessage}</span>
          </div>
        )}

        {/* Main hub card */}
        <div className="overflow-visible rounded-xl border border-line bg-canvas shadow-xs">
          {/* Segmented tabs */}
          <div className="flex items-center gap-4 border-b border-line bg-subtle/50 px-12 py-8">
            {tabs.map((tab) => {
              const active = resolvedTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "h-28 rounded-control px-12 text-caption font-medium transition-colors cursor-pointer",
                    active
                      ? "bg-canvas text-primary shadow-2xs border border-line"
                      : "text-secondary hover:text-primary hover:bg-subtle",
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="p-16">
            {loading ? (
              <div className="flex items-center justify-center gap-8 py-28 text-caption text-secondary">
                <Loader2 className="size-15 animate-spin" />
                <span>Loading teams…</span>
              </div>
            ) : resolvedTab === "my-teams" ? (
              <div className="flex flex-col gap-12">
                {(() => {
                  const activeTeam =
                    teams.find((t) => t.id === selectedTeamId) ?? teams[0];
                  const busy = Boolean(activeTeam && selectingId === activeTeam.id);
                  return (
                    <>
                      <div className="flex flex-col gap-6">
                        <span className="text-label-strong text-primary">Selected team</span>
                        <DropdownMenu className="block w-full">
                          <DropdownMenuTrigger
                            render={
                              <Button variant="outline" className="w-full justify-between">
                                <span className="flex min-w-0 items-center gap-8">
                                  <Users className="size-15 shrink-0 text-secondary" />
                                  <span className="truncate">
                                    {activeTeam?.name ?? "Choose a team"}
                                  </span>
                                  {activeTeam?.role && (
                                    <Badge variant="secondary" className="capitalize">
                                      {activeTeam.role}
                                    </Badge>
                                  )}
                                </span>
                                <ChevronsUpDown className="size-14 shrink-0 text-secondary" />
                              </Button>
                            }
                          />
                          <DropdownMenuContent className="min-w-56 w-full">
                            <DropdownMenuGroup>
                              <DropdownMenuLabel>Your Teams</DropdownMenuLabel>
                              <DropdownMenuRadioGroup
                                value={activeTeam?.id ?? ""}
                                onValueChange={(id) => setSelectedTeamId(id)}
                              >
                                {teams.map((team) => (
                                  <DropdownMenuRadioItem key={team.id} value={team.id}>
                                    <Users />
                                    <span className="truncate">{team.name}</span>
                                    {team.role && (
                                      <Badge variant="secondary" className="ml-auto capitalize">
                                        {team.role}
                                      </Badge>
                                    )}
                                  </DropdownMenuRadioItem>
                                ))}
                              </DropdownMenuRadioGroup>
                            </DropdownMenuGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                        {activeTeam?.description && (
                          <p className="text-caption text-secondary">{activeTeam.description}</p>
                        )}
                      </div>

                      <Button
                        size="md"
                        className="w-full"
                        disabled={!activeTeam || selectingId !== null}
                        onClick={() => activeTeam && handleSelectTeam(activeTeam.id)}
                      >
                        {busy ? (
                          <Loader2 className="size-14 animate-spin" />
                        ) : (
                          <ArrowRight className="size-14" />
                        )}
                        <span>{busy ? "Opening…" : "Continue to workspace"}</span>
                      </Button>
                    </>
                  );
                })()}
              </div>
            ) : resolvedTab === "browse" ? (
              <div className="flex flex-col gap-12">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-10 size-14 -translate-y-1/2 text-secondary" />
                  <Input
                    value={searchQuery}
                    onChange={(e) => handleSearch(e.target.value)}
                    placeholder="Search available teams…"
                    className="pl-30"
                    aria-label="Search available teams"
                  />
                </div>

                {availableTeams.length > 0 ? (
                  <div className="flex flex-col gap-8">
                    {availableTeams.map((team) => {
                      const isPending = team.requestStatus === "pending";
                      const isBusy = submittingTeamId === team.id;
                      const showNoteBox = requestingTeamId === team.id;

                      return (
                        <div
                          key={team.id}
                          className="flex flex-col gap-10 rounded-control border border-line bg-canvas p-12"
                        >
                          <div className="flex flex-col gap-8 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-6">
                                <span className="truncate text-label-strong text-primary">
                                  {team.name}
                                </span>
                                {isPending ? (
                                  <Badge variant="amber">
                                    <Clock className="size-11" />
                                    Pending
                                  </Badge>
                                ) : team.canDirectJoin ? (
                                  <Badge variant="sage">Open</Badge>
                                ) : (
                                  <Badge variant="secondary">Approval required</Badge>
                                )}
                                {team.allowedDomains && (
                                  <Badge variant="outline">@{team.allowedDomains}</Badge>
                                )}
                              </div>
                              {team.description && (
                                <p className="mt-4 text-caption text-secondary">
                                  {team.description}
                                </p>
                              )}
                            </div>

                            <div className="shrink-0">
                              {isPending ? (
                                <Button variant="outline" size="sm" disabled>
                                  <Check className="size-13" />
                                  <span>Requested</span>
                                </Button>
                              ) : team.canDirectJoin ? (
                                <Button
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => handleDirectJoin(team)}
                                >
                                  {isBusy && <Loader2 className="size-13 animate-spin" />}
                                  <span>Join</span>
                                </Button>
                              ) : (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setRequestingTeamId(showNoteBox ? null : team.id);
                                    setRequestNote("");
                                  }}
                                >
                                  <span>{showNoteBox ? "Cancel" : "Request access"}</span>
                                </Button>
                              )}
                            </div>
                          </div>

                          {showNoteBox && !isPending && (
                            <div className="flex flex-col gap-8 border-t border-line pt-10 sm:flex-row">
                              <Input
                                value={requestNote}
                                onChange={(e) => setRequestNote(e.target.value)}
                                placeholder="Optional note for the team owner…"
                                className="flex-1"
                                autoFocus
                              />
                              <Button
                                size="sm"
                                disabled={isBusy}
                                onClick={() => handleSendRequest(team)}
                              >
                                {isBusy && <Loader2 className="size-13 animate-spin" />}
                                <span>Send request</span>
                              </Button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-6 rounded-control border border-dashed border-line px-16 py-24 text-center">
                    <Users className="size-18 text-secondary" />
                    <p className="text-body font-medium text-primary">
                      {searchQuery.trim() ? "No matching teams" : "No discoverable teams yet"}
                    </p>
                    <p className="text-caption text-secondary max-w-[340px]">
                      {searchQuery.trim()
                        ? "Try a different search term or ask for an invite link."
                        : canCreate
                          ? "Create the first team above, or paste an invite link if you received one."
                          : "Ask a team owner for an invite link or wait for an administrator to add you."}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-8">
                {pendingRequests.length > 0 ? (
                  pendingRequests.map((req) => (
                    <div
                      key={req.id}
                      className="flex items-center justify-between gap-12 rounded-control border border-line bg-canvas px-14 py-12"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-label-strong text-primary">{req.teamName}</p>
                        <p className="mt-2 text-caption text-secondary">
                          Sent {new Date(req.createdAt).toLocaleDateString()} · Waiting for owner
                          approval
                        </p>
                      </div>
                      <Badge variant="amber">
                        <Clock className="size-11" />
                        Pending
                      </Badge>
                    </div>
                  ))
                ) : (
                  <div className="flex flex-col items-center gap-6 rounded-control border border-dashed border-line px-16 py-24 text-center">
                    <Clock className="size-18 text-secondary" />
                    <p className="text-body font-medium text-primary">No pending requests</p>
                    <p className="text-caption text-secondary">
                      Requests you send from Browse teams will appear here until approved.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer links */}
        <div className="flex items-center justify-between text-caption text-secondary px-4">
          <div className="flex items-center gap-8">
            <span className="font-medium text-primary">harsha</span>
            <span aria-hidden="true">|</span>
            <span>Team workspace</span>
          </div>
          <div className="flex items-center gap-12">
            {isPlatformAdmin && (
              <button
                type="button"
                onClick={() => void navigate({ to: "/admin" })}
                className="hover:text-primary transition-colors cursor-pointer"
              >
                Admin
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void post("/api/auth/sign-out").finally(() => {
                  clearSessionClientStorage();
                  invalidateAuthStatus();
                  void navigate({ to: "/sign-in" });
                });
              }}
              className="hover:text-primary transition-colors cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>

      <CreateTeamDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreatedAndEnter={(team) => {
          void navigate({ to: "/workspace", search: { team: team.id } });
        }}
      />
    </div>
  );
}

export function ChooseTeamScreen() {
  return <TeamHub />;
}

export function TeamAccessPendingScreen() {
  return <TeamHub initialTab="browse" />;
}

export function CreateFirstTeamScreen() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});

  return (
    <AuthLayout>
      <PageIntro
        eyebrow="Administration"
        title="Create the first team"
        description="You administer tester but do not belong to a team yet. Team data lives inside teams."
      />
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          const body = formDataRecord(event.currentTarget);
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post<CreateTeamResponse>("/api/teams", {
            name: body.name,
            description: body.description ?? "",
          })
            .then(async (result) => {
              invalidateAuthStatus();
              await navigate({ to: "/workspace", search: { team: result.team.id } });
            })
            .catch((error: unknown) => {
              const state = apiErrorState(error);
              setFormMessage(state.formMessage);
              setValidationErrors(state.validationErrors);
            })
            .finally(() => setPending(false));
        }}
      >
        {formMessage && <FormMessage>{formMessage}</FormMessage>}
        <TextField name="name" label="Team name" autoComplete="off" isRequired />
        <TextField
          name="description"
          label="Description"
          autoComplete="off"
          description="Optional. Shown to members when they choose a team."
        />
        <PrimaryAction isDisabled={pending}>
          {pending ? "Creating…" : "Create team and continue"}
        </PrimaryAction>
      </AuthForm>
      <div className="flex flex-col gap-8 pt-4">
        <TextAction
          onPress={() => {
            invalidateAuthStatus();
            void navigate({ to: "/admin" });
          }}
        >
          Skip for now — Continue to Admin Dashboard (Solo) →
        </TextAction>
      </div>
      <Note>
        You become the team owner. Other administrators do not see its data unless invited.
      </Note>
    </AuthLayout>
  );
}

export function WorkspaceScreen() {
  const { team: teamIdFromSearch } = useSearch({ strict: false }) as { team?: string };
  const navigate = useNavigate();
  const [name, setName] = useState("Your team");
  const [email, setEmail] = useState<string | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [joinRequests, setJoinRequests] = useState<JoinRequestInfo[]>([]);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [hasTeam, setHasTeam] = useState<boolean | null>(null);

  const loadRequests = (teamId: string) => {
    void get<TeamJoinRequestsResponse>(`/api/teams/${teamId}/join-requests`)
      .then((data) => setJoinRequests(data.requests.filter((r) => r.status === "pending")))
      .catch(() => {});
  };

  useEffect(() => {
    void get<{
      user: { email: string; fullName: string; platformRole: "admin" | "member" };
      team: TeamInfo | null;
    }>("/api/auth/me")
      .then((me) => {
        setEmail(me.user.email);
        setIsPlatformAdmin(me.user.platformRole === "admin");
        if (me.team?.name) {
          setName(me.team.name);
          setHasTeam(true);
        } else {
          setHasTeam(false);
        }
        if (me.team?.id && (me.team.role === "owner" || me.user.platformRole === "admin")) {
          loadRequests(me.team.id);
        }
      })
      .catch(() => {
        /* guard should prevent anonymous access */
      });
  }, [teamIdFromSearch]);

  const handleReview = (requestId: string, action: "approve" | "reject") => {
    setReviewMessage(null);
    void post<{ request: JoinRequestInfo }>(`/api/teams/join-requests/${requestId}/review`, {
      action,
      role: "member",
    })
      .then(() => {
        setReviewMessage(`Request ${action === "approve" ? "approved" : "declined"}.`);
        if (teamIdFromSearch) loadRequests(teamIdFromSearch);
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setReviewMessage(state.formMessage);
      });
  };

  if (hasTeam === false && isPlatformAdmin) {
    return (
      <AppLayout activeTeamId={null}>
        <div className="flex flex-col gap-20">
          <PageIntro
            eyebrow={["Signed in", email ?? "Admin account"]}
            title="Solo Mode (No Team Selected)"
            description="You are currently operating in Solo mode. Shared workspace features require a team."
          />
          <Notice title="Platform Administration">
            As a platform administrator, you can manage users, tunnels, platform settings, and MCP
            tools directly from the Admin Console. To collaborate with team members or access shared
            team resources, create a team.
          </Notice>
          <div className="flex flex-wrap items-center gap-12 pt-8">
            <TextAction
              onPress={() => {
                void navigate({ to: "/teams/new" });
              }}
            >
              Create a team →
            </TextAction>
            <TextAction
              onPress={() => {
                void navigate({ to: "/admin" });
              }}
            >
              Go to Admin Dashboard →
            </TextAction>
          </div>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout activeTeamId={teamIdFromSearch}>
      <div className="flex flex-col gap-20">
        <PageIntro
          eyebrow={["Signed in", email ?? "Your account"]}
          title={name}
          description={`You are signed in${email ? ` as ${email}` : ""}. More workspace features will appear here.`}
        />
        {reviewMessage && <Notice title="Update">{reviewMessage}</Notice>}
        <Notice title="Team context active">
          {teamIdFromSearch
            ? "Only resources granted to this team are available."
            : "Select or create a team to access team data."}
        </Notice>
        {joinRequests.length > 0 && (
          <div className="flex flex-col gap-10 rounded-control border border-line bg-subtle px-16 py-14">
            <p className="text-label-strong text-primary">
              Pending join requests ({joinRequests.length})
            </p>
            <ul className="flex flex-col gap-12">
              {joinRequests.map((req) => (
                <li key={req.id} className="flex flex-col gap-4 border-b border-line pb-8">
                  <p className="text-body font-semibold text-primary">
                    {req.userName} ({req.userEmail})
                  </p>
                  {req.message && (
                    <p className="text-caption text-secondary">Note: "{req.message}"</p>
                  )}
                  <div className="flex gap-12 pt-2">
                    <TextAction onPress={() => handleReview(req.id, "approve")}>
                      Approve as Member
                    </TextAction>
                    <TextAction onPress={() => handleReview(req.id, "reject")}>Decline</TextAction>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex items-center justify-between border-t border-line pt-14">
          {isPlatformAdmin ? (
            <TextAction
              onPress={() => {
                void navigate({
                  to: "/admin",
                  search: teamIdFromSearch ? { team: teamIdFromSearch } : {},
                });
              }}
            >
              Platform administration →
            </TextAction>
          ) : (
            <span />
          )}
          <TextAction
            onPress={() => {
              void post("/api/auth/sign-out").finally(() => {
                clearSessionClientStorage();
                invalidateAuthStatus();
                void navigate({ to: "/sign-in" });
              });
            }}
          >
            Sign out
          </TextAction>
        </div>
      </div>
    </AppLayout>
  );
}
