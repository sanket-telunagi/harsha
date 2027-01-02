import { useNavigate } from "@tanstack/react-router";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { Notice, PageIntro, TextAction, TextField } from "ui";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { get } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { AppLayout } from "@/shell/app-layout";
import type { JoinRequestInfo, TeamInfo, TeamJoinRequestsResponse, UserInfo } from "../api";
import { DEFAULT_AVATAR_COLORS, UserAvatar, useUserProfile } from "../avatar";
import { type AuthStatus, fetchAuthStatus } from "../status";

function platformRoleLabel(role: "admin" | "member"): string {
  return role === "admin" ? "Platform administrator" : "Member";
}

function teamRoleLabel(role: TeamInfo["role"]): string {
  return role === "owner" ? "Owner" : "Member";
}

export function AccountScreen() {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [user, setUser] = useState<UserInfo | null>(null);
  const [team, setTeam] = useState<TeamInfo | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [myRequests, setMyRequests] = useState<JoinRequestInfo[]>([]);
  const [avatarSaved, setAvatarSaved] = useState(false);

  const email = user?.email ?? "";
  const [profile, updateProfile] = useUserProfile(email);

  useEffect(() => {
    void get<{ user: UserInfo; team: TeamInfo | null }>("/api/auth/me")
      .then((res) => {
        setUser(res.user);
        setTeam(res.team);
        if (!localStorage.getItem("tester_user_profile")) {
          updateProfile({
            avatarSeed: res.user.email || "user",
          });
        }
      })
      .catch(() => {});

    void fetchAuthStatus()
      .then(setAuthStatus)
      .catch(() => {});
    void get<TeamJoinRequestsResponse>("/api/teams/join-requests/mine")
      .then((res) => setMyRequests(res.requests))
      .catch(() => {});
  }, []);

  const handleImageUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        updateProfile({
          avatarType: "upload",
          avatarImageData: reader.result,
        });
        setAvatarSaved(true);
        setTimeout(() => setAvatarSaved(false), 3500);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRandomizeIdenticon = () => {
    const randomSeed = Math.random().toString(36).substring(2, 12);
    updateProfile({
      avatarType: "identicon",
      avatarSeed: randomSeed,
    });
    setAvatarSaved(true);
    setTimeout(() => setAvatarSaved(false), 3500);
  };

  const displayName = user?.fullName?.trim() || email || "Account";
  const canUseWorkbook = authStatus?.allowPersonalWorkbook !== false;
  const canCreateTeam = user?.platformRole === "admin" || Boolean(authStatus?.allowCreateTeam);
  const pendingRequests = myRequests.filter((r) => r.status === "pending");

  return (
    <AppLayout>
      <div className="flex flex-col gap-16">
        <PageIntro compact eyebrow="Account" title="My account" />

        {avatarSaved && (
          <Notice title="Avatar updated">Your avatar preference is saved on this device.</Notice>
        )}

        <section className="flex flex-col gap-12 rounded-xl border border-line bg-canvas p-16">
          <div className="flex items-center gap-16">
            <div className="size-48 shrink-0 overflow-hidden rounded-lg border border-line bg-subtle">
              <UserAvatar profile={profile} size={48} className="h-full w-full object-cover" />
            </div>
            <div className="min-w-0 flex flex-col gap-4">
              <h2 className="truncate text-label-strong text-primary">{displayName}</h2>
              {email && <p className="truncate text-caption text-secondary">{email}</p>}
              <div className="flex flex-wrap items-center gap-x-12 gap-y-4 text-caption text-secondary">
                {team ? (
                  <span>
                    {team.name} · {teamRoleLabel(team.role)}
                  </span>
                ) : (
                  <Badge variant="warn">Individual member · No active team</Badge>
                )}
                {user && <span>{platformRoleLabel(user.platformRole)}</span>}
              </div>
            </div>
          </div>
        </section>

        {/* Team Membership & Permissions Card */}
        <section className="flex flex-col gap-14 rounded-xl border border-line bg-canvas p-16">
          <div className="flex flex-col gap-8 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-8">
                <h3 className="text-label-strong text-primary">Team Membership & Access</h3>
                {team ? (
                  <Badge variant="good">Team Member</Badge>
                ) : (
                  <Badge variant="warn">Individual</Badge>
                )}
              </div>
              <p className="max-w-xl text-caption text-secondary">
                {team
                  ? `Assigned to ${team.name} with ${teamRoleLabel(team.role)} permissions.`
                  : "Signed in as an individual member. Request access to an existing team to unlock shared workspaces, corporate databases, and SSH tunnels."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-8">
              <button
                type="button"
                onClick={() => void navigate({ to: team ? "/teams" : "/teams/pending" })}
                className="rounded-control border border-line bg-subtle px-12 py-6 text-caption font-medium text-primary hover:bg-canvas transition-colors"
              >
                {team ? "Switch team…" : "Browse teams →"}
              </button>
              {canCreateTeam && (
                <button
                  type="button"
                  onClick={() => void navigate({ to: "/teams/new" })}
                  className="rounded-control border border-line bg-subtle px-12 py-6 text-caption font-medium text-primary hover:bg-canvas transition-colors"
                >
                  Create team
                </button>
              )}
              {canUseWorkbook && (
                <button
                  type="button"
                  onClick={() => void navigate({ to: "/databases/workbook" })}
                  className="rounded-control bg-primary px-12 py-6 text-caption font-medium text-canvas hover:opacity-90 transition-opacity"
                >
                  Open SQLite Workbook →
                </button>
              )}
            </div>
          </div>

          {!team && (
            <div className="flex flex-col gap-12 border-t border-line pt-12">
              <div className="rounded-control border border-line bg-subtle/40 p-12">
                <span className="text-caption font-medium text-primary">
                  Member Feature Privileges (Managed by Admin)
                </span>
                <div className="mt-8 grid grid-cols-1 gap-8 sm:grid-cols-2 text-caption">
                  <div className="flex items-center gap-6 text-[#047857]">
                    <span className="size-6 shrink-0 rounded-full bg-[#10b981]" />
                    <span>Personal Profile & Identity customization</span>
                  </div>
                  <div className="flex items-center gap-6 text-[#047857]">
                    <span className="size-6 shrink-0 rounded-full bg-[#10b981]" />
                    <span>Multi-factor authentication & recovery keys</span>
                  </div>
                  <div
                    className={`flex items-center gap-6 ${
                      canUseWorkbook ? "text-[#047857]" : "text-secondary opacity-60"
                    }`}
                  >
                    <span
                      className={`size-6 shrink-0 rounded-full ${
                        canUseWorkbook ? "bg-[#10b981]" : "bg-placeholder"
                      }`}
                    />
                    <span>
                      Private SQLite Sandbox (
                      {canUseWorkbook ? "Allowed" : "Disabled by admin policy"})
                    </span>
                  </div>
                  <div className="flex items-center gap-6 text-secondary opacity-70">
                    <span className="size-6 shrink-0 rounded-full bg-placeholder" />
                    <span>Corporate SSH Tunnels (Team membership required)</span>
                  </div>
                </div>
              </div>

              {pendingRequests.length > 0 && (
                <div className="flex flex-col gap-8">
                  <span className="text-caption font-medium text-primary">
                    Active Join Requests ({pendingRequests.length})
                  </span>
                  <div className="flex flex-col gap-6">
                    {pendingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="flex items-center justify-between rounded-control border border-line bg-canvas p-10"
                      >
                        <div className="flex flex-col gap-2">
                          <span className="text-body font-medium text-primary">{req.teamName}</span>
                          <span className="text-caption text-secondary">
                            Submitted {new Date(req.createdAt).toLocaleDateString()}
                            {req.message ? ` · "${req.message}"` : ""}
                          </span>
                        </div>
                        <Badge variant="warn">Awaiting owner review</Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="flex flex-col gap-14 rounded-xl border border-line bg-canvas p-16">
          <div className="flex flex-col gap-8 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h3 className="text-label-strong text-primary">Avatar</h3>
              <p className="text-caption text-secondary">
                Shown in the shell and team views. Stored on this device only.
              </p>
            </div>
            <Tabs
              value={profile.avatarType}
              onValueChange={(val) => updateProfile({ avatarType: val as "identicon" | "upload" })}
            >
              <TabsList variant="default">
                <TabsTrigger value="identicon">Identicon</TabsTrigger>
                <TabsTrigger value="upload">Upload</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          {profile.avatarType === "identicon" ? (
            <div className="flex flex-col gap-14 border-t border-line pt-12 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-16">
                <div className="size-54 shrink-0 overflow-hidden rounded-lg border border-line bg-subtle">
                  <UserAvatar profile={profile} size={54} className="h-full w-full" />
                </div>
                <div className="flex flex-col gap-4">
                  <span className="text-body font-medium text-primary">
                    Seed <span className="font-mono text-secondary">{profile.avatarSeed}</span>
                  </span>
                  <p className="text-caption text-secondary">
                    Pick a color and randomize until the pattern works for you.
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-10 sm:items-end">
                <div className="flex items-center gap-4">
                  {DEFAULT_AVATAR_COLORS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => updateProfile({ avatarColor: c.hex })}
                      title={c.name}
                      style={{ backgroundColor: c.hex }}
                      className={`size-22 rounded-full border border-canvas transition-transform ${
                        profile.avatarColor === c.hex
                          ? "scale-125 ring-2 ring-primary"
                          : "hover:scale-110"
                      }`}
                    />
                  ))}
                </div>
                <TextAction onPress={handleRandomizeIdenticon}>Randomize pattern</TextAction>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-12 border-t border-line pt-12 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-16">
                <div className="size-54 shrink-0 overflow-hidden rounded-lg border border-line bg-subtle">
                  {profile.avatarImageData ? (
                    <img
                      src={profile.avatarImageData}
                      alt="Uploaded avatar"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-caption text-placeholder">
                      No file
                    </div>
                  )}
                </div>
                <p className="text-caption text-secondary">
                  PNG, JPG, or SVG. Stored locally on this device.
                </p>
              </div>

              <div className="flex flex-col gap-8 sm:items-end">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="hidden"
                />
                <TextAction onPress={() => fileInputRef.current?.click()}>Choose image…</TextAction>
                {profile.avatarImageData && (
                  <TextAction
                    onPress={() =>
                      updateProfile({
                        avatarImageData: null,
                        avatarType: "identicon",
                      })
                    }
                  >
                    Use identicon instead
                  </TextAction>
                )}
              </div>
            </div>
          )}
        </section>

        {email && (
          <section className="flex flex-col gap-10 rounded-xl border border-line bg-canvas p-16">
            <h3 className="text-label-strong text-primary">Sign-in</h3>
            <TextField
              name="email"
              label="Email"
              defaultValue={email}
              isReadOnly
              description="Account email is managed by your administrator."
            />
          </section>
        )}

        <div className="border-t border-line pt-14">
          <TextAction
            onPress={() => {
              if (team) {
                void navigate({ to: "/workspace" });
              } else {
                void navigate({ to: "/teams" });
              }
            }}
          >
            {team ? "← Back to workspace" : "Explore teams & join requests →"}
          </TextAction>
        </div>
      </div>
    </AppLayout>
  );
}
