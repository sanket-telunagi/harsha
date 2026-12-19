import { useNavigate, useSearch } from "@tanstack/react-router";
import { AlertCircle, ArrowRight, Check, GalleryVerticalEnd, Loader2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import {
  AuthForm,
  AuthLayout,
  FormMessage,
  Note,
  Notice,
  PageIntro,
  PrimaryAction,
  SummaryList,
  TeamOption,
  TeamOptionGroup,
  TextAction,
  TextField,
} from "ui";
import { get, post } from "@/api/client";
import { UiSdkButton } from "@/components/ui-sdk/button";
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
import { apiErrorState, formDataRecord } from "../form";
import { clearSessionClientStorage, invalidateAuthStatus } from "../status";

export function ChooseTeamScreen() {
  const navigate = useNavigate();
  const [teams, setTeams] = useState<TeamInfo[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);

  useEffect(() => {
    void get<TeamsListResponse>("/api/teams")
      .then((data) => {
        setTeams(data.teams);
        if (data.teams.length > 0 && data.teams[0]) {
          setSelectedTeamId((curr) => curr || data.teams[0]!.id);
        }
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage);
      })
      .finally(() => setLoading(false));
  }, []);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !selectedTeamId) return;
    setPending(true);
    setFormMessage(null);
    void post<{ team: TeamInfo }>("/api/session/team", { teamId: selectedTeamId })
      .then(async (result) => {
        invalidateAuthStatus();
        await navigate({ to: "/workspace", search: { team: result.team.id } });
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage);
      })
      .finally(() => setPending(false));
  }

  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-[24px] bg-white p-[24px] font-[family-name:var(--font-geist)] text-[#0a0a0a] antialiased md:p-[40px] dark:bg-[#09090b] dark:text-[#fafafa]">
      <div className="w-full max-w-[384px]">
        <div className="flex flex-col gap-[24px]">
          <form onSubmit={handleSubmit} noValidate>
            <div className="flex flex-col gap-[20px]">
              <div className="flex flex-col items-center gap-[8px] text-center">
                <div className="flex size-[32px] items-center justify-center rounded-[6px] text-[#0a0a0a] dark:text-[#fafafa]">
                  <GalleryVerticalEnd className="size-[24px]" strokeWidth={1.75} />
                </div>
                <h1 className="text-[20px] leading-[28px] font-bold tracking-[-0.015em] text-[#0a0a0a] dark:text-[#fafafa]">
                  Choose a team
                </h1>
                <p className="text-[13px] leading-[19px] font-normal text-[#737373] dark:text-[#a3a3a3]">
                  Select one of the teams you are allowed to access.
                </p>
              </div>

              {formMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-[8px] rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.06] px-[12px] py-[10px] text-[13px] leading-[18px] text-[#dc2626] dark:border-[#ef4444]/30 dark:bg-[#ef4444]/10 dark:text-[#fca5a5]"
                >
                  <AlertCircle className="mt-[1px] size-[15px] shrink-0" />
                  <span>{formMessage}</span>
                </div>
              )}

              <div className="flex flex-col gap-[12px]">
                {loading ? (
                  <div className="flex items-center justify-center gap-[8px] rounded-[6px] border border-[#e5e5e5] py-[20px] text-[13px] text-[#737373] dark:border-white/15 dark:text-[#a3a3a3]">
                    <Loader2 className="size-[15px] animate-spin" />
                    <span>Loading teams…</span>
                  </div>
                ) : teams.length > 0 ? (
                  <fieldset className="flex flex-col gap-[8px]">
                    <legend className="sr-only">Authorized teams</legend>
                    {teams.map((team) => {
                      const selected = team.id === selectedTeamId;
                      return (
                        <label
                          key={team.id}
                          className={cn(
                            "flex cursor-pointer items-start gap-[12px] rounded-[6px] border px-[12px] py-[10px] transition-colors",
                            selected
                              ? "border-[#171717] bg-[#f5f5f5]/70 dark:border-[#e5e5e5] dark:bg-white/[0.06]"
                              : "border-[#e5e5e5] bg-transparent hover:bg-[#f5f5f5]/40 dark:border-white/15 dark:hover:bg-white/[0.03]",
                          )}
                        >
                          <input
                            type="radio"
                            name="team"
                            value={team.id}
                            checked={selected}
                            onChange={() => setSelectedTeamId(team.id)}
                            className="sr-only"
                          />
                          <div className="flex min-w-0 flex-1 flex-col gap-[2px]">
                            <div className="flex items-center gap-[8px]">
                              <span className="truncate text-[14px] font-medium text-[#0a0a0a] dark:text-[#fafafa]">
                                {team.name}
                              </span>
                              {team.role && (
                                <span className="shrink-0 rounded-[4px] border border-[#e5e5e5] px-[6px] py-[1px] text-[11px] font-medium text-[#737373] capitalize dark:border-white/15 dark:text-[#a3a3a3]">
                                  {team.role}
                                </span>
                              )}
                            </div>
                            {team.description && (
                              <span className="text-[12px] leading-[17px] text-[#737373] dark:text-[#a3a3a3]">
                                {team.description}
                              </span>
                            )}
                          </div>
                          <span
                            aria-hidden="true"
                            className={cn(
                              "mt-[2px] flex size-[18px] shrink-0 items-center justify-center rounded-full border",
                              selected
                                ? "border-[#171717] bg-[#171717] text-[#fafafa] dark:border-[#e5e5e5] dark:bg-[#e5e5e5] dark:text-[#171717]"
                                : "border-[#d4d4d4] dark:border-white/25",
                            )}
                          >
                            {selected && <Check className="size-[11px]" strokeWidth={2.5} />}
                          </span>
                        </label>
                      );
                    })}
                  </fieldset>
                ) : (
                  <div className="flex flex-col items-center gap-[6px] rounded-[6px] border border-dashed border-[#e5e5e5] px-[16px] py-[20px] text-center dark:border-white/15">
                    <Users className="size-[18px] text-[#737373] dark:text-[#a3a3a3]" />
                    <p className="text-[13px] font-medium text-[#0a0a0a] dark:text-[#fafafa]">
                      No teams yet
                    </p>
                    <p className="text-[12px] text-[#737373] dark:text-[#a3a3a3]">
                      Request to join an existing team or create a new one below.
                    </p>
                  </div>
                )}

                <UiSdkButton
                  type="submit"
                  size="md"
                  className="mt-[4px] w-full"
                  disabled={pending || loading || teams.length === 0 || !selectedTeamId}
                >
                  {pending && <Loader2 className="size-[15px] animate-spin" />}
                  <span>{pending ? "Continuing…" : "Continue to workspace"}</span>
                </UiSdkButton>
              </div>
            </div>
          </form>

          <div className="flex flex-col gap-[8px]">
            <UiSdkButton
              variant="outline"
              size="md"
              className="w-full justify-between"
              onClick={() => {
                void navigate({ to: "/teams/pending" });
              }}
            >
              <span>Find &amp; request to join teams</span>
              <ArrowRight className="size-[15px]" aria-hidden="true" />
            </UiSdkButton>
            <UiSdkButton
              variant="outline"
              size="md"
              className="w-full justify-between"
              onClick={() => {
                void navigate({ to: "/teams/new" });
              }}
            >
              <span>Create a new team</span>
              <ArrowRight className="size-[15px]" aria-hidden="true" />
            </UiSdkButton>
          </div>

          <p className="flex items-center justify-center gap-[10px] px-[24px] text-center text-[13px] leading-[20px] text-[#737373] dark:text-[#a3a3a3]">
            <span className="font-medium text-[#0a0a0a] dark:text-[#fafafa]">harsha</span>
            <span aria-hidden="true" className="text-[#d4d4d4] dark:text-white/25">
              |
            </span>
            <span>Team workspace</span>
          </p>
        </div>
      </div>
    </div>
  );
}

export function TeamAccessPendingScreen() {
  const navigate = useNavigate();
  const [availableTeams, setAvailableTeams] = useState<AvailableTeamRow[]>([]);
  const [myRequests, setMyRequests] = useState<JoinRequestInfo[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});

  const loadData = (query = searchQuery) => {
    const q = query.trim() ? `?search=${encodeURIComponent(query.trim())}` : "";
    void get<AvailableTeamsResponse>(`/api/teams/available${q}`)
      .then((data) => {
        setAvailableTeams(data.teams);
        if (!selectedTeamId && data.teams.length > 0) {
          const firstEligible = data.teams.find((t) => t.requestStatus !== "pending");
          if (firstEligible) setSelectedTeamId(firstEligible.id);
        }
      })
      .catch(() => {});
    void get<TeamJoinRequestsResponse>("/api/teams/join-requests/mine")
      .then((data) => setMyRequests(data.requests))
      .catch(() => {});
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(() => {
      void get<TeamsListResponse>("/api/teams")
        .then(async (res) => {
          if (res.teams && res.teams.length > 0) {
            invalidateAuthStatus();
            await navigate({ to: "/workspace", search: { team: res.teams[0]?.id } });
          }
        })
        .catch(() => {});
      loadData();
    }, 3000);
    return () => clearInterval(interval);
  }, []);

  const selectedTeam = availableTeams.find((t) => t.id === selectedTeamId);
  const pendingRequests = myRequests.filter((r) => r.status === "pending");

  return (
    <AuthLayout>
      <PageIntro
        eyebrow="Account active"
        title="Team access pending"
        description="Your account is active, but it is not assigned to an active team."
      />
      {formMessage && <FormMessage>{formMessage}</FormMessage>}
      {successMessage && <Notice title="Update">{successMessage}</Notice>}

      {pendingRequests.length > 0 && (
        <SummaryList
          label="Pending access requests"
          emptyMessage=""
          items={pendingRequests.map((req) => ({
            id: req.id,
            title: req.teamName,
            detail: `Submitted on ${new Date(req.createdAt).toLocaleDateString()} · Waiting for team owner approval`,
          }))}
        />
      )}

      <div className="flex flex-col gap-10">
        <TextField
          name="search"
          type="search"
          label="Search teams"
          placeholder="Filter by team name or description"
          value={searchQuery}
          onChange={(val) => {
            setSearchQuery(val);
            loadData(val);
          }}
        />

        {availableTeams.length > 0 ? (
          <AuthForm
            validationErrors={validationErrors}
            onSubmit={(event) => {
              event.preventDefault();
              const body = formDataRecord(event.currentTarget);
              const targetTeamId = (body.team as string) || selectedTeamId;
              const targetTeam = availableTeams.find((t) => t.id === targetTeamId);
              if (!targetTeam) return;

              setPending(true);
              setFormMessage(null);
              setSuccessMessage(null);
              setValidationErrors({});

              if (targetTeam.canDirectJoin) {
                // Direct join for open teams
                void post<{ team: TeamInfo }>(`/api/teams/${targetTeam.id}/join`, {})
                  .then(async (res) => {
                    invalidateAuthStatus();
                    await navigate({ to: "/workspace", search: { team: res.team.id } });
                  })
                  .catch((error: unknown) => {
                    const state = apiErrorState(error);
                    setFormMessage(state.formMessage);
                    setValidationErrors(state.validationErrors);
                  })
                  .finally(() => setPending(false));
              } else {
                // Request access for approval-required teams
                void post<{ request: JoinRequestInfo }>(
                  `/api/teams/${targetTeam.id}/join-requests`,
                  {
                    message: body.message ?? "",
                  },
                )
                  .then(() => {
                    setSuccessMessage("Your join request was sent to the team owner.");
                    loadData();
                  })
                  .catch((error: unknown) => {
                    const state = apiErrorState(error);
                    setFormMessage(state.formMessage);
                    setValidationErrors(state.validationErrors);
                  })
                  .finally(() => setPending(false));
              }
            }}
          >
            <TeamOptionGroup
              name="team"
              aria-label="Available teams"
              value={selectedTeamId}
              onChange={setSelectedTeamId}
              isRequired
            >
              {availableTeams.map((team) => {
                let badge = "Requires approval";
                if (team.requestStatus === "pending") {
                  badge = "Request pending approval";
                } else if (team.canDirectJoin) {
                  badge = "Open team · Join directly";
                } else if (team.allowedDomains) {
                  badge = `Restricted to @${team.allowedDomains}`;
                }

                return (
                  <TeamOption
                    key={team.id}
                    value={team.id}
                    title={team.name}
                    description={`${badge}${team.description ? ` · ${team.description}` : ""}`}
                  />
                );
              })}
            </TeamOptionGroup>

            {selectedTeam && !selectedTeam.canDirectJoin && (
              <TextField
                name="message"
                label="Note for team owner"
                autoComplete="off"
                description="Optional. Let the owner know who you are and why you need access."
              />
            )}

            <PrimaryAction isDisabled={pending || availableTeams.length === 0}>
              {pending
                ? "Processing…"
                : selectedTeam?.canDirectJoin
                  ? "Join team directly"
                  : "Request to join team"}
            </PrimaryAction>
          </AuthForm>
        ) : (
          <Notice title="No matching teams found">
            {searchQuery
              ? "No teams match your search term. Clear your search or contact your administrator."
              : "There are no discoverable teams currently available. Contact an administrator to create a team or invite you."}
          </Notice>
        )}
      </div>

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
    </AuthLayout>
  );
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
