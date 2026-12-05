import { useNavigate, useSearch } from "@tanstack/react-router";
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
import { invalidateAuthStatus } from "../status";

export function ChooseTeamScreen() {
  const navigate = useNavigate();
  const [teams, setTeams] = useState<TeamInfo[]>([]);
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});

  useEffect(() => {
    void get<TeamsListResponse>("/api/teams")
      .then((data) => setTeams(data.teams))
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage);
      });
  }, []);

  return (
    <AuthLayout>
      <PageIntro
        eyebrow="Authorized teams"
        title="Choose a team"
        description="Select one of the teams you are allowed to access."
      />
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          const body = formDataRecord(event.currentTarget);
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post<{ team: TeamInfo }>("/api/session/team", { teamId: body.team })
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
        <TeamOptionGroup name="team" aria-label="Teams" defaultValue={teams[0]?.id} isRequired>
          {teams.map((team) => (
            <TeamOption
              key={team.id}
              value={team.id}
              title={team.name}
              description={team.description ?? ""}
            />
          ))}
        </TeamOptionGroup>
        <PrimaryAction isDisabled={pending || teams.length === 0}>
          {pending ? "Continuing…" : "Continue to workspace"}
        </PrimaryAction>
      </AuthForm>
      <div className="flex flex-col gap-8 pt-4">
        <TextAction
          onPress={() => {
            void navigate({ to: "/teams/pending" });
          }}
        >
          Find & request to join teams →
        </TextAction>
        <TextAction
          onPress={() => {
            void navigate({ to: "/teams/new" });
          }}
        >
          Create a new team →
        </TextAction>
      </div>
    </AuthLayout>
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
