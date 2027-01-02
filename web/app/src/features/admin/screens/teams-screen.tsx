import { useNavigate, useSearch } from "@tanstack/react-router";
import { Archive, ArchiveRestore, Plus, Trash2, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Tabs, TabsList, TabsTrigger } from "ui";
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
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiErrorState } from "../../auth/form";
import {
  adminApi,
  type AdminTeamDetailResponse,
  type AdminTeamListItem,
  type AdminTeamListResponse,
  type AdminTeamQueuesResponse,
  type AdminUserListItem,
  formatRelativeTime,
  type TeamJoinPolicy,
  type TeamRole,
} from "../api";
import { AdminCallout, AdminField, AdminSelect } from "../components/admin-primitives";
import { type AdminColumn, AdminDataTable, DataTableToolbar } from "../components/data-table";
import { DetailDrawer } from "../components/detail-drawer";
import type { AdminListSearch } from "../search";

export function AdminTeamsScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as AdminListSearch;
  const activeTab = search.tab === "queues" ? "queues" : "teams";
  const page = search.page ?? 1;
  const pageSize = search.pageSize ?? 25;
  const sort = search.sort ?? "created_at_desc";
  const q = search.q ?? "";
  const statusFilter = search.status ?? "";

  const [data, setData] = useState<AdminTeamListResponse | null>(null);
  const [queues, setQueues] = useState<AdminTeamQueuesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(q);

  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminTeamDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [allUsers, setAllUsers] = useState<AdminUserListItem[]>([]);
  const [memberUserId, setMemberUserId] = useState("");
  const [memberRole, setMemberRole] = useState<TeamRole>("member");

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newPolicy, setNewPolicy] = useState<TeamJoinPolicy>("request");
  const [newDomains, setNewDomains] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const updateSearch = useCallback(
    (patch: Partial<AdminListSearch>) => {
      void navigate({ to: "/admin/teams", search: { ...search, ...patch } });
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

  const loadTeams = useCallback(() => {
    setLoading(true);
    setError(null);
    adminApi
      .listTeams({ page, pageSize, q, status: statusFilter, sort })
      .then(setData)
      .catch((err: unknown) => {
        setError(apiErrorState(err).formMessage ?? "Failed to load teams.");
      })
      .finally(() => setLoading(false));
  }, [page, pageSize, q, statusFilter, sort]);

  const loadQueues = useCallback(() => {
    setLoading(true);
    setError(null);
    adminApi
      .getTeamQueues()
      .then(setQueues)
      .catch((err: unknown) => {
        setError(apiErrorState(err).formMessage ?? "Failed to load team queues.");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (activeTab === "queues") loadQueues();
    else loadTeams();
  }, [activeTab, loadTeams, loadQueues]);

  const openDetail = useCallback((teamId: string) => {
    setSelectedTeamId(teamId);
    setDetailLoading(true);
    setMemberUserId("");
    setMemberRole("member");
    Promise.all([
      adminApi.getTeam(teamId),
      adminApi.listUsers({ page: 1, pageSize: 200, status: "active" }),
    ])
      .then(([teamDetail, usersRes]) => {
        setDetail(teamDetail);
        setAllUsers(usersRes.items);
      })
      .catch((err: unknown) => {
        toast.error(apiErrorState(err).formMessage ?? "Failed to load team details.");
      })
      .finally(() => setDetailLoading(false));
  }, []);

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      const res = await adminApi.createTeam({
        name: newName,
        description: newDesc,
        joinPolicy: newPolicy,
        allowedDomains: newDomains,
      });
      toast.success(`Created team "${res.team.name}".`);
      setCreateOpen(false);
      setNewName("");
      setNewDesc("");
      setNewDomains("");
      loadTeams();
    } catch (err: unknown) {
      setCreateError(apiErrorState(err).formMessage ?? "Failed to create team.");
    } finally {
      setCreating(false);
    }
  };

  const handleToggleArchive = async (team: AdminTeamListItem) => {
    const nextStatus = team.status === "active" ? "archived" : "active";
    try {
      const updated = await adminApi.updateTeam(team.id, { status: nextStatus });
      setDetail(updated);
      loadTeams();
      toast.success(`Team ${nextStatus}.`);
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to update team.");
    }
  };

  const handleAddMember = async () => {
    if (!detail || !memberUserId) return;
    try {
      const updated = await adminApi.upsertTeamMember(detail.team.id, {
        userId: memberUserId,
        role: memberRole,
        status: "active",
      });
      setDetail(updated);
      setMemberUserId("");
      loadTeams();
      toast.success("Member updated.");
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to update member.");
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!detail) return;
    try {
      const updated = await adminApi.removeTeamMember(detail.team.id, userId);
      setDetail(updated);
      loadTeams();
      toast.success("Member removed.");
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? "Failed to remove member.");
    }
  };

  const columns: AdminColumn<AdminTeamListItem>[] = [
    {
      id: "team",
      header: "Team",
      sortKey: "name",
      cell: (row) => (
        <div className="flex flex-col">
          <span className="text-label-strong text-primary">{row.name}</span>
          {row.description && (
            <span className="line-clamp-1 text-caption text-secondary">{row.description}</span>
          )}
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <Badge variant={row.status === "active" ? "good" : "secondary"}>{row.status}</Badge>
      ),
    },
    {
      id: "policy",
      header: "Join Policy",
      cell: (row) => <Badge variant="outline">{row.joinPolicy}</Badge>,
    },
    {
      id: "members",
      header: "Members",
      sortKey: "members",
      className: "tabular-nums text-caption text-primary",
      cell: (row) => row.memberCount,
    },
    {
      id: "pending",
      header: "Queues",
      className: "text-caption text-secondary tabular-nums",
      cell: (row) =>
        `${row.pendingRequestCount} req · ${row.activeInviteCount} inv`,
    },
    {
      id: "created",
      header: "Created",
      sortKey: "created_at",
      className: "tabular-nums text-caption text-secondary whitespace-nowrap",
      cell: (row) => formatRelativeTime(row.createdAt),
    },
  ];

  return (
    <div className="flex flex-col gap-14">
      <Tabs
        value={activeTab}
        onValueChange={(key) =>
          updateSearch({ tab: key === "queues" ? "queues" : undefined, page: undefined })
        }
      >
        <TabsList>
          <TabsTrigger value="teams">Teams</TabsTrigger>
          <TabsTrigger value="queues">Pending Requests & Invitations</TabsTrigger>
        </TabsList>
      </Tabs>

      {activeTab === "teams" ? (
        <>
          <DataTableToolbar
            search={searchInput}
            searchPlaceholder="Search teams…"
            onSearchChange={setSearchInput}
            filters={[
              {
                id: "status",
                label: "Status",
                value: statusFilter,
                options: [
                  { label: "Active", value: "active" },
                  { label: "Archived", value: "archived" },
                ],
                onChange: (val) => updateSearch({ status: val || undefined, page: undefined }),
              },
            ]}
            hasActiveFilters={Boolean(q || statusFilter)}
            onResetFilters={() => {
              setSearchInput("");
              updateSearch({ q: undefined, status: undefined, page: undefined });
            }}
            onRefresh={loadTeams}
            refreshing={loading}
            actions={
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="size-14" />
                Create team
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
            onPageSizeChange={(ps) =>
              updateSearch({ pageSize: ps !== 25 ? ps : undefined, page: undefined })
            }
            onRowClick={(row) => openDetail(row.id)}
            emptyTitle="No teams found"
            emptyDescription="Create a team workspace to get started."
          />
        </>
      ) : (
        <div className="flex flex-col gap-16">
          <section className="flex flex-col gap-8">
            <h2 className="text-label-strong text-primary">
              Join Requests ({queues?.joinRequests.length ?? 0})
            </h2>
            <div className="overflow-hidden rounded-lg border border-line bg-field">
              {!queues || queues.joinRequests.length === 0 ? (
                <div className="px-16 py-32 text-center text-caption text-secondary">
                  No join requests found across teams.
                </div>
              ) : (
                <Table className="text-caption">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="h-36 px-12">Team</TableHead>
                      <TableHead className="h-36 px-12">User</TableHead>
                      <TableHead className="h-36 px-12">Role</TableHead>
                      <TableHead className="h-36 px-12">Status</TableHead>
                      <TableHead className="h-36 px-12">Requested</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {queues.joinRequests.map((jr) => (
                      <TableRow key={jr.id}>
                        <TableCell className="px-12 py-8 font-medium text-caption text-primary whitespace-nowrap">
                          {jr.teamName}
                        </TableCell>
                        <TableCell className="px-12 py-8 text-caption text-secondary">
                          {jr.userName} ({jr.userEmail})
                        </TableCell>
                        <TableCell className="px-12 py-8">
                          <Badge variant="outline">{jr.role}</Badge>
                        </TableCell>
                        <TableCell className="px-12 py-8">
                          <Badge
                            variant={
                              jr.status === "pending"
                                ? "warn"
                                : jr.status === "approved"
                                  ? "good"
                                  : "secondary"
                            }
                          >
                            {jr.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-12 py-8 text-caption tabular-nums text-secondary whitespace-nowrap">
                          {formatRelativeTime(jr.createdAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </section>

          <section className="flex flex-col gap-8">
            <h2 className="text-label-strong text-primary">
              Invitations ({queues?.invitations.length ?? 0})
            </h2>
            <div className="w-full min-w-0 overflow-hidden rounded-lg border border-line bg-field">
              {!queues || queues.invitations.length === 0 ? (
                <div className="px-16 py-32 text-center text-caption text-secondary">
                  No invitations found across teams.
                </div>
              ) : (
                <Table className="text-caption">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="h-36 px-12">Team</TableHead>
                      <TableHead className="h-36 px-12">Email</TableHead>
                      <TableHead className="h-36 px-12">Role</TableHead>
                      <TableHead className="h-36 px-12">Status</TableHead>
                      <TableHead className="h-36 px-12">Expires</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {queues.invitations.map((inv) => (
                      <TableRow key={inv.id}>
                        <TableCell className="px-12 py-8 font-medium text-caption text-primary whitespace-nowrap">
                          {inv.teamName}
                        </TableCell>
                        <TableCell className="px-12 py-8 text-caption text-secondary">
                          {inv.email ?? "Open link"}
                        </TableCell>
                        <TableCell className="px-12 py-8">
                          <Badge variant="outline">{inv.role}</Badge>
                        </TableCell>
                        <TableCell className="px-12 py-8">
                          <Badge variant={inv.usedAt ? "secondary" : "good"}>
                            {inv.usedAt ? "used" : "open"}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-12 py-8 font-mono text-[11px] text-secondary whitespace-nowrap">
                          {inv.expiresAt}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Create Team Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent widthClass="max-w-[460px]">
          <form onSubmit={handleCreateTeam} className="flex flex-col gap-14">
            <DialogHeader>
              <DialogTitle>Create Team</DialogTitle>
              <DialogDescription>Provision a new multi-tenant workspace.</DialogDescription>
            </DialogHeader>
            {createError && <AdminCallout variant="error">{createError}</AdminCallout>}
            <AdminField label="Name" htmlFor="admin-team-name">
              <Input
                id="admin-team-name"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Platform Engineering"
                className="h-34 px-10"
              />
            </AdminField>
            <AdminField label="Description" htmlFor="admin-team-desc">
              <Input
                id="admin-team-desc"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Optional short description"
                className="h-34 px-10"
              />
            </AdminField>
            <div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
              <AdminField label="Join policy" htmlFor="admin-team-policy">
                <AdminSelect
                  id="admin-team-policy"
                  value={newPolicy}
                  onValueChange={(next) => setNewPolicy(next as TeamJoinPolicy)}
                  options={[
                    { value: "request", label: "Request approval" },
                    { value: "open", label: "Open join" },
                    { value: "invite_only", label: "Invite only" },
                  ]}
                />
              </AdminField>
              <AdminField label="Allowed domains" htmlFor="admin-team-domains">
                <Input
                  id="admin-team-domains"
                  value={newDomains}
                  onChange={(e) => setNewDomains(e.target.value)}
                  placeholder="company.com"
                  className="h-34 px-10"
                />
              </AdminField>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? "Creating…" : "Create team"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Team Detail Drawer */}
      <DetailDrawer
        open={Boolean(selectedTeamId)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedTeamId(null);
            setDetail(null);
          }
        }}
        title={detail ? detail.team.name : "Team Details"}
        description={detail ? `${detail.team.id} · ${detail.team.joinPolicy}` : "Loading team…"}
      >
        {detailLoading || !detail ? (
          <p className="text-caption text-secondary">Loading team details…</p>
        ) : (
          <div className="flex flex-col gap-20">
            <div className="flex flex-wrap items-center justify-between gap-8">
              <div className="flex items-center gap-8">
                <Badge variant={detail.team.status === "active" ? "good" : "secondary"}>
                  {detail.team.status}
                </Badge>
                <Badge variant="outline">{detail.team.memberCount} members</Badge>
              </div>
              <Button
                size="sm"
                variant={detail.team.status === "active" ? "destructive" : "outline"}
                onClick={() => void handleToggleArchive(detail.team)}
              >
                {detail.team.status === "active" ? (
                  <>
                    <Archive className="size-14" /> Archive
                  </>
                ) : (
                  <>
                    <ArchiveRestore className="size-14" /> Restore
                  </>
                )}
              </Button>
            </div>

            <section className="flex flex-col gap-8">
              <h3 className="text-eyebrow uppercase tracking-[0.05em] text-secondary">
                Add / Update Member
              </h3>
              <div className="flex flex-wrap items-center gap-8">
                <div className="min-w-[180px] flex-1">
                  <AdminSelect
                    size="sm"
                    ariaLabel="Select user"
                    value={memberUserId}
                    onValueChange={setMemberUserId}
                    placeholder="Select user…"
                    options={allUsers.map((u) => ({
                      value: u.id,
                      label: `${u.fullName} (${u.email})`,
                    }))}
                  />
                </div>
                <div className="w-[120px] shrink-0">
                  <AdminSelect
                    size="sm"
                    ariaLabel="Team role"
                    value={memberRole}
                    onValueChange={(next) => setMemberRole(next as TeamRole)}
                    options={[
                      { value: "member", label: "Member" },
                      { value: "editor", label: "Editor" },
                      { value: "owner", label: "Owner" },
                    ]}
                  />
                </div>
                <Button size="sm" disabled={!memberUserId} onClick={() => void handleAddMember()}>
                  <UserPlus className="size-14" />
                  Save
                </Button>
              </div>
            </section>

            <section className="flex flex-col gap-8">
              <h3 className="text-eyebrow uppercase tracking-[0.05em] text-secondary">
                Members ({detail.members.length})
              </h3>
              {detail.members.length === 0 ? (
                <p className="text-caption text-secondary">No members in this team yet.</p>
              ) : (
                <div className="divide-y divide-line rounded-lg border border-line">
                  {detail.members.map((m) => (
                    <div
                      key={m.userId}
                      className="flex items-center justify-between gap-10 px-12 py-8"
                    >
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-label text-primary">{m.fullName}</span>
                        <span className="truncate text-[11px] text-secondary">{m.email}</span>
                      </div>
                      <div className="flex items-center gap-6">
                        <Badge variant="outline">{m.role}</Badge>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${m.email}`}
                          onClick={() => void handleRemoveMember(m.userId)}
                        >
                          <Trash2 className="size-13 text-secondary hover:text-line-error" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </DetailDrawer>
    </div>
  );
}
