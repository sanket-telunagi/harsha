import { useNavigate, useSearch } from "@tanstack/react-router";
import { Copy, KeyRound, Plus, ShieldOff, UserCheck, UserMinus, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { getInitials } from "@/lib/format";
import { apiErrorState } from "../../auth/form";
import {
  adminApi,
  type AdminTeamListItem,
  type AdminUserDetailResponse,
  type AdminUserListItem,
  type AdminUserListResponse,
  formatBytes,
  formatRelativeTime,
  type PlatformRole,
  type TeamRole,
} from "../api";
import { type AdminColumn, AdminDataTable, DataTableToolbar } from "../components/data-table";
import { DetailDrawer } from "../components/detail-drawer";
import { ReauthDialog } from "../components/reauth-dialog";
import type { AdminListSearch } from "../search";

type PendingReauth =
  | { kind: "role"; userId: string; email: string; nextRole: PlatformRole }
  | { kind: "disable"; userId: string; email: string }
  | { kind: "reset-mfa"; userId: string; email: string }
  | null;

export function AdminUsersScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as AdminListSearch;
  const page = search.page ?? 1;
  const pageSize = search.pageSize ?? 25;
  const sort = search.sort ?? "created_at_desc";
  const q = search.q ?? "";
  const roleFilter = search.role ?? "";
  const statusFilter = search.status ?? "";

  const [data, setData] = useState<AdminUserListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(q);

  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [teams, setTeams] = useState<AdminTeamListItem[]>([]);
  const [newEmail, setNewEmail] = useState("");
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState<PlatformRole>("member");
  const [newPassword, setNewPassword] = useState("");
  const [newTeamId, setNewTeamId] = useState("");
  const [newTeamRole, setNewTeamRole] = useState<TeamRole>("member");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [issuedResetLink, setIssuedResetLink] = useState<string | null>(null);

  const [reauth, setReauth] = useState<PendingReauth>(null);
  const [reauthBusy, setReauthBusy] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);

  const updateSearch = useCallback(
    (patch: Partial<AdminListSearch>) => {
      void navigate({
        to: "/admin/users",
        search: { ...search, ...patch },
      });
    },
    [navigate, search],
  );

  useEffect(() => {
    setSearchInput(q);
  }, [q]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput !== q) {
        updateSearch({ q: searchInput || undefined, page: undefined });
      }
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput, q, updateSearch]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    adminApi
      .listUsers({ page, pageSize, q, role: roleFilter, status: statusFilter, sort })
      .then(setData)
      .catch((err: unknown) => {
        setError(apiErrorState(err).formMessage ?? "Failed to load users.");
      })
      .finally(() => setLoading(false));
  }, [page, pageSize, q, roleFilter, statusFilter, sort]);

  useEffect(() => {
    load();
  }, [load]);

  const openDetail = useCallback((userId: string) => {
    setSelectedUserId(userId);
    setIssuedResetLink(null);
    setDetailLoading(true);
    adminApi
      .getUser(userId)
      .then(setDetail)
      .catch((err: unknown) => {
        toast.error(apiErrorState(err).formMessage ?? "Failed to load user details.");
      })
      .finally(() => setDetailLoading(false));
  }, []);

  const openCreateDialog = () => {
    setCreateError(null);
    setIssuedResetLink(null);
    setNewEmail("");
    setNewName("");
    setNewRole("member");
    setNewPassword("");
    setNewTeamId("");
    setNewTeamRole("member");
    setCreateOpen(true);
    adminApi
      .listTeams({ page: 1, pageSize: 100, status: "active" })
      .then((res) => setTeams(res.items))
      .catch(() => {});
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      const res = await adminApi.createUser({
        email: newEmail,
        fullName: newName,
        platformRole: newRole,
        password: newPassword.trim() || undefined,
        teamId: newTeamId || undefined,
        teamRole: newTeamRole,
      });
      toast.success(`Created account ${res.user.email}`);
      setCreateOpen(false);
      load();
      if (res.resetToken) {
        const link = `${window.location.origin}/reset-password/new?token=${res.resetToken}`;
        openDetail(res.user.id);
        setIssuedResetLink(link);
      }
    } catch (err: unknown) {
      setCreateError(apiErrorState(err).formMessage ?? "Could not create user.");
    } finally {
      setCreating(false);
    }
  };

  const handleEnableUser = async (userId: string) => {
    try {
      const updated = await adminApi.updateUser(userId, { status: "active" });
      setDetail(updated);
      load();
      toast.success("Account re-activated.");
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to enable account.");
    }
  };

  const handleResetPassword = async (userId: string) => {
    try {
      const res = await adminApi.resetUserPassword(userId);
      const link = `${window.location.origin}/reset-password/new?token=${res.resetToken}`;
      setIssuedResetLink(link);
      toast.success(
        res.emailed ? "Password reset email sent." : "Reset link generated (copy below).",
      );
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to generate reset link.");
    }
  };

  const handleRevokeSessions = async (userId: string) => {
    try {
      const res = await adminApi.revokeUserSessions(userId);
      toast.success(`Revoked ${res.revokedCount} session${res.revokedCount === 1 ? "" : "s"}.`);
      openDetail(userId);
      load();
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to revoke sessions.");
    }
  };

  const executeReauth = async (currentPassword: string) => {
    if (!reauth) return;
    setReauthBusy(true);
    setReauthError(null);
    try {
      if (reauth.kind === "role") {
        const updated = await adminApi.updateUser(reauth.userId, {
          platformRole: reauth.nextRole,
          currentPassword,
        });
        setDetail(updated);
        toast.success(`Updated role to ${reauth.nextRole}.`);
      } else if (reauth.kind === "disable") {
        const updated = await adminApi.updateUser(reauth.userId, {
          status: "disabled",
          currentPassword,
        });
        setDetail(updated);
        toast.success("Account disabled and active sessions revoked.");
      } else if (reauth.kind === "reset-mfa") {
        await adminApi.resetUserMfa(reauth.userId, currentPassword);
        openDetail(reauth.userId);
        toast.success("MFA authenticator and recovery codes cleared.");
      }
      setReauth(null);
      load();
    } catch (err: unknown) {
      setReauthError(apiErrorState(err).formMessage ?? "Action failed.");
    } finally {
      setReauthBusy(false);
    }
  };

  const columns: AdminColumn<AdminUserListItem>[] = [
    {
      id: "user",
      header: "Account",
      sortKey: "name",
      cell: (row) => (
        <div className="flex items-center gap-10">
          <div className="flex size-28 shrink-0 items-center justify-center rounded-full border border-line bg-subtle text-[11px] font-semibold text-primary">
            {getInitials(row.fullName, row.email)}
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-label-strong text-primary">{row.fullName}</span>
            <span className="truncate text-caption text-secondary">{row.email}</span>
          </div>
        </div>
      ),
    },
    {
      id: "role",
      header: "Role",
      cell: (row) => (
        <Badge variant={row.platformRole === "admin" ? "default" : "secondary"}>
          {row.platformRole === "admin" ? "Admin" : "Member"}
        </Badge>
      ),
    },
    {
      id: "status",
      header: "Status",
      sortKey: "status",
      cell: (row) => (
        <Badge
          variant={
            row.status === "active" ? "good" : row.status === "disabled" ? "bad" : "secondary"
          }
        >
          {row.status}
        </Badge>
      ),
    },
    {
      id: "mfa",
      header: "MFA",
      cell: (row) => (
        <Badge variant={row.mfaEnabled ? "good" : "secondary"}>
          {row.mfaEnabled ? "TOTP On" : "Off"}
        </Badge>
      ),
    },
    {
      id: "teams",
      header: "Teams",
      className: "tabular-nums text-caption text-secondary",
      cell: (row) => row.teamCount,
    },
    {
      id: "sessions",
      header: "Sessions",
      className: "tabular-nums text-caption text-secondary",
      cell: (row) => row.activeSessionCount,
    },
    {
      id: "lastSeen",
      header: "Last Seen",
      sortKey: "last_seen",
      className: "tabular-nums text-caption text-secondary whitespace-nowrap",
      cell: (row) => formatRelativeTime(row.lastSeenAt),
    },
  ];

  const hasFilters = Boolean(q || roleFilter || statusFilter);

  return (
    <div className="flex flex-col gap-14">
      <DataTableToolbar
        search={searchInput}
        searchPlaceholder="Search by name, email, or ID…"
        onSearchChange={setSearchInput}
        filters={[
          {
            id: "role",
            label: "Role",
            value: roleFilter,
            options: [
              { label: "Admin", value: "admin" },
              { label: "Member", value: "member" },
            ],
            onChange: (val) => updateSearch({ role: val || undefined, page: undefined }),
          },
          {
            id: "status",
            label: "Status",
            value: statusFilter,
            options: [
              { label: "Active", value: "active" },
              { label: "Disabled", value: "disabled" },
              { label: "Setup", value: "setup" },
            ],
            onChange: (val) => updateSearch({ status: val || undefined, page: undefined }),
          },
        ]}
        hasActiveFilters={hasFilters}
        onResetFilters={() => {
          setSearchInput("");
          updateSearch({ q: undefined, role: undefined, status: undefined, page: undefined });
        }}
        onRefresh={load}
        refreshing={loading}
        actions={
          <Button size="sm" onClick={openCreateDialog}>
            <Plus className="size-14" />
            Create user
          </Button>
        }
      />

      <AdminDataTable
        rows={data?.items ?? []}
        columns={columns}
        getRowId={(r) => r.id}
        loading={loading}
        error={error}
        sort={sort}
        onSortChange={(next) => updateSearch({ sort: next, page: undefined })}
        meta={data?.meta}
        onPageChange={(p) => updateSearch({ page: p > 1 ? p : undefined })}
        onPageSizeChange={(ps) => updateSearch({ pageSize: ps !== 25 ? ps : undefined, page: undefined })}
        onRowClick={(row) => openDetail(row.id)}
        emptyTitle="No users found"
        emptyDescription="Create a user or adjust your filters."
      />

      {/* Create User Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent widthClass="max-w-[500px]">
          <form onSubmit={handleCreate} className="flex flex-col gap-16">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-8">
                <UserPlus className="size-16" />
                Create User Account
              </DialogTitle>
              <DialogDescription>
                Leave password blank to generate a 24-hour password setup link.
              </DialogDescription>
            </DialogHeader>

            {createError && (
              <div className="rounded-md border border-line-error/30 bg-line-error/8 px-12 py-8 text-caption text-line-error">
                {createError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
              <label className="flex flex-col gap-4 text-label text-primary">
                Full name
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Jane Doe"
                  className="h-34 rounded-md border border-line-strong bg-field px-10 text-body text-primary"
                />
              </label>
              <label className="flex flex-col gap-4 text-label text-primary">
                Email
                <input
                  required
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="jane@company.com"
                  className="h-34 rounded-md border border-line-strong bg-field px-10 text-body text-primary"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
              <label className="flex flex-col gap-4 text-label text-primary">
                Platform role
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as PlatformRole)}
                  className="h-34 rounded-md border border-line-strong bg-field px-10 text-body text-primary"
                >
                  <option value="member">Member</option>
                  <option value="admin">Platform Admin</option>
                </select>
              </label>
              <label className="flex flex-col gap-4 text-label text-primary">
                Initial password (optional)
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 12 chars, or blank"
                  className="h-34 rounded-md border border-line-strong bg-field px-10 text-body text-primary"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
              <label className="flex flex-col gap-4 text-label text-primary">
                Assign team (optional)
                <select
                  value={newTeamId}
                  onChange={(e) => setNewTeamId(e.target.value)}
                  className="h-34 rounded-md border border-line-strong bg-field px-10 text-body text-primary"
                >
                  <option value="">No team yet</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-4 text-label text-primary">
                Team role
                <select
                  disabled={!newTeamId}
                  value={newTeamRole}
                  onChange={(e) => setNewTeamRole(e.target.value as TeamRole)}
                  className="h-34 rounded-md border border-line-strong bg-field px-10 text-body text-primary disabled:opacity-50"
                >
                  <option value="member">Member</option>
                  <option value="editor">Editor</option>
                  <option value="owner">Owner</option>
                </select>
              </label>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? "Creating…" : "Create account"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* User Detail Drawer */}
      <DetailDrawer
        open={Boolean(selectedUserId)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedUserId(null);
            setDetail(null);
            setIssuedResetLink(null);
          }
        }}
        title={detail ? detail.user.fullName : "User Details"}
        description={detail ? `${detail.user.email} · ${detail.user.id}` : "Loading account…"}
      >
        {detailLoading || !detail ? (
          <p className="text-caption text-secondary">Loading account details…</p>
        ) : (
          <div className="flex flex-col gap-20">
            <div className="flex flex-wrap items-center gap-8">
              <Badge variant={detail.user.platformRole === "admin" ? "default" : "secondary"}>
                {detail.user.platformRole === "admin" ? "Platform Admin" : "Member"}
              </Badge>
              <Badge
                variant={
                  detail.user.status === "active"
                    ? "good"
                    : detail.user.status === "disabled"
                      ? "bad"
                      : "secondary"
                }
              >
                {detail.user.status}
              </Badge>
              <Badge variant={detail.user.mfaEnabled ? "good" : "secondary"}>
                {detail.user.mfaEnabled ? "TOTP Enabled" : "TOTP Not Set"}
              </Badge>
              <Badge variant="outline">DB {formatBytes(detail.databaseBytes)}</Badge>
            </div>

            {issuedResetLink && (
              <div className="flex flex-col gap-6 rounded-lg border border-line-strong bg-subtle/60 p-12">
                <span className="text-label-strong text-primary">One-time password setup link</span>
                <div className="flex items-center gap-8">
                  <code className="flex-1 truncate rounded border border-line bg-field px-8 py-4 font-mono text-[11px] text-primary">
                    {issuedResetLink}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard.writeText(issuedResetLink);
                      toast.success("Copied reset link.");
                    }}
                  >
                    <Copy className="size-13" />
                    Copy
                  </Button>
                </div>
              </div>
            )}

            <section className="flex flex-col gap-8">
              <h3 className="text-eyebrow uppercase tracking-[0.05em] text-secondary">Actions</h3>
              <div className="flex flex-wrap gap-8">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setReauthError(null);
                    setReauth({
                      kind: "role",
                      userId: detail.user.id,
                      email: detail.user.email,
                      nextRole: detail.user.platformRole === "admin" ? "member" : "admin",
                    });
                  }}
                >
                  {detail.user.platformRole === "admin" ? "Demote to Member" : "Promote to Admin"}
                </Button>

                {detail.user.status === "disabled" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleEnableUser(detail.user.id)}
                  >
                    <UserCheck className="size-14" />
                    Re-activate
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      setReauthError(null);
                      setReauth({
                        kind: "disable",
                        userId: detail.user.id,
                        email: detail.user.email,
                      });
                    }}
                  >
                    <UserMinus className="size-14" />
                    Disable account
                  </Button>
                )}

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleResetPassword(detail.user.id)}
                >
                  <KeyRound className="size-14" />
                  Issue reset link
                </Button>

                {detail.user.mfaEnabled && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setReauthError(null);
                      setReauth({
                        kind: "reset-mfa",
                        userId: detail.user.id,
                        email: detail.user.email,
                      });
                    }}
                  >
                    <ShieldOff className="size-14" />
                    Reset MFA
                  </Button>
                )}

                {detail.sessions.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleRevokeSessions(detail.user.id)}
                  >
                    Revoke {detail.sessions.length} session{detail.sessions.length === 1 ? "" : "s"}
                  </Button>
                )}
              </div>
            </section>

            <section className="flex flex-col gap-8">
              <h3 className="text-eyebrow uppercase tracking-[0.05em] text-secondary">
                Team Memberships ({detail.teams.length})
              </h3>
              {detail.teams.length === 0 ? (
                <p className="text-caption text-secondary">Not assigned to any team.</p>
              ) : (
                <div className="divide-y divide-line rounded-lg border border-line">
                  {detail.teams.map((tm) => (
                    <div
                      key={tm.teamId}
                      className="flex items-center justify-between px-12 py-8 text-caption"
                    >
                      <span className="font-medium text-primary">{tm.teamName}</span>
                      <div className="flex items-center gap-6">
                        <Badge variant="outline">{tm.role}</Badge>
                        <Badge variant={tm.status === "active" ? "good" : "warn"}>{tm.status}</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="flex flex-col gap-8">
              <h3 className="text-eyebrow uppercase tracking-[0.05em] text-secondary">
                Active Sessions ({detail.sessions.length})
              </h3>
              {detail.sessions.length === 0 ? (
                <p className="text-caption text-secondary">No active browser sessions.</p>
              ) : (
                <div className="divide-y divide-line rounded-lg border border-line">
                  {detail.sessions.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-8 px-12 py-8 text-caption"
                    >
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-primary">
                          {s.userAgent || "Unknown client"}
                        </span>
                        <span className="font-mono text-[11px] text-secondary">
                          {s.clientIp ?? "—"} · seen {formatRelativeTime(s.lastSeenAt)}
                        </span>
                      </div>
                      <Badge variant="secondary">{s.stage}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="flex flex-col gap-8">
              <h3 className="text-eyebrow uppercase tracking-[0.05em] text-secondary">
                Personal Access Tokens ({detail.tokens.length})
              </h3>
              {detail.tokens.length === 0 ? (
                <p className="text-caption text-secondary">No access tokens issued.</p>
              ) : (
                <div className="divide-y divide-line rounded-lg border border-line">
                  {detail.tokens.map((tok) => (
                    <div
                      key={tok.id}
                      className="flex items-center justify-between gap-8 px-12 py-8 text-caption"
                    >
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate font-medium text-primary">{tok.name}</span>
                        <span className="font-mono text-[11px] text-secondary">
                          {tok.tokenPrefix}… · {tok.teamName}
                        </span>
                      </div>
                      <Badge variant={tok.revokedAt ? "bad" : "good"}>
                        {tok.revokedAt ? "revoked" : "active"}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </DetailDrawer>

      <ReauthDialog
        open={Boolean(reauth)}
        onOpenChange={(open) => {
          if (!open) setReauth(null);
        }}
        title={
          reauth?.kind === "disable"
            ? "Disable user account?"
            : reauth?.kind === "reset-mfa"
              ? "Reset user MFA?"
              : "Change platform role?"
        }
        description={
          reauth?.kind === "disable"
            ? `Disabling ${reauth.email} immediately revokes all active browser sessions.`
            : reauth?.kind === "reset-mfa"
              ? `Clears TOTP credentials and recovery codes for ${reauth.email}.`
              : reauth?.kind === "role"
                ? `Change ${reauth.email} to platform role "${reauth.nextRole}".`
                : ""
        }
        confirmLabel={
          reauth?.kind === "disable"
            ? "Disable account"
            : reauth?.kind === "reset-mfa"
              ? "Reset MFA"
              : "Confirm role change"
        }
        destructive={reauth?.kind === "disable" || reauth?.kind === "reset-mfa"}
        busy={reauthBusy}
        error={reauthError}
        onConfirm={executeReauth}
      />
    </div>
  );
}
