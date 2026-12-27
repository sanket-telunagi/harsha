import {
  ArrowRight,
  Check,
  ChevronsUpDown,
  Copy,
  Link2,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useState } from "react";
import { FormMessage } from "ui";
import { post } from "@/api/client";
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
import type { CreateTeamResponse, TeamInfo } from "../api";
import { apiErrorState } from "../form";
import { invalidateAuthStatus } from "../status";

type JoinPolicy = "request" | "open" | "invite_only";
type InviteRole = "member" | "editor" | "owner";

interface CreatedInvite {
  id: string;
  email: string | null;
  role: InviteRole;
  url: string;
}

interface CreateInvitationResponse {
  invitation: {
    id: string;
    email: string | null;
    role: InviteRole;
    inviteUrl?: string;
  };
  token: string;
}

export interface CreateTeamDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreatedAndEnter: (team: TeamInfo) => void;
}

const POLICY_OPTIONS: {
  value: JoinPolicy;
  label: string;
  hint: string;
  icon: typeof Users;
}[] = [
  {
    value: "request",
    label: "Request approval",
    hint: "Visible in browse; owner approves requests.",
    icon: ShieldCheck,
  },
  {
    value: "open",
    label: "Open",
    hint: "Anyone signed in can join immediately.",
    icon: Users,
  },
  {
    value: "invite_only",
    label: "Invite only",
    hint: "Hidden from browse; invite link required.",
    icon: Lock,
  },
];

export function CreateTeamDialog({
  open,
  onOpenChange,
  onCreatedAndEnter,
}: CreateTeamDialogProps) {
  const [step, setStep] = useState<"details" | "invite">("details");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [joinPolicy, setJoinPolicy] = useState<JoinPolicy>("request");
  const [allowedDomains, setAllowedDomains] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createdTeam, setCreatedTeam] = useState<TeamInfo | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<InviteRole>("member");
  const [inviting, setInviting] = useState(false);
  const [invites, setInvites] = useState<CreatedInvite[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [entering, setEntering] = useState(false);

  const reset = () => {
    setStep("details");
    setName("");
    setDescription("");
    setJoinPolicy("request");
    setAllowedDomains("");
    setCreating(false);
    setError(null);
    setCreatedTeam(null);
    setInviteEmail("");
    setInviteRole("member");
    setInviting(false);
    setInvites([]);
    setCopiedId(null);
    setEntering(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next && createdTeam && step === "invite") {
      // Team already exists; refresh auth status on close
      invalidateAuthStatus();
    }
    if (!next) {
      reset();
    }
    onOpenChange(next);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || creating) return;
    setCreating(true);
    setError(null);
    try {
      const res = await post<CreateTeamResponse>("/api/teams", {
        name: trimmedName,
        description: description.trim(),
        joinPolicy,
        allowedDomains: joinPolicy === "invite_only" ? "" : allowedDomains.trim(),
      });
      // Select the new team right away so owner-guarded invite endpoints work
      await post<{ team: TeamInfo }>("/api/session/team", { teamId: res.team.id });
      invalidateAuthStatus();
      setCreatedTeam(res.team);
      setStep("invite");
      toast.success(`Created team "${res.team.name}".`);
    } catch (err: unknown) {
      const state = apiErrorState(err);
      setError(
        state.formMessage ??
          Object.values(state.validationErrors)[0]?.toString() ??
          "Could not create team.",
      );
    } finally {
      setCreating(false);
    }
  };

  const handleCreateInvite = async (shareableLink = false) => {
    if (!createdTeam || inviting) return;
    const emailValue = shareableLink ? null : inviteEmail.trim() || null;
    if (!shareableLink && !emailValue) {
      setError("Enter an email address or use Create shareable link.");
      return;
    }
    setInviting(true);
    setError(null);
    try {
      const res = await post<CreateInvitationResponse>(
        `/api/teams/${createdTeam.id}/invitations`,
        {
          email: emailValue,
          role: inviteRole,
          expiresInDays: 7,
        },
      );
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const relUrl = res.invitation.inviteUrl ?? `/invitations/accept?token=${res.token}`;
      const fullUrl = `${origin}${relUrl}`;
      setInvites((prev) => [
        {
          id: res.invitation.id,
          email: res.invitation.email,
          role: res.invitation.role,
          url: fullUrl,
        },
        ...prev,
      ]);
      setInviteEmail("");
      toast.success(emailValue ? `Invite link created for ${emailValue}.` : "Shareable invite link created.");
    } catch (err: unknown) {
      const state = apiErrorState(err);
      setError(state.formMessage ?? "Could not create invitation.");
    } finally {
      setInviting(false);
    }
  };

  const handleCopy = (inv: CreatedInvite) => {
    void navigator.clipboard.writeText(inv.url);
    setCopiedId(inv.id);
    setTimeout(() => setCopiedId((curr) => (curr === inv.id ? null : curr)), 2000);
    toast.success("Invite link copied.");
  };

  const handleEnter = () => {
    if (!createdTeam || entering) return;
    setEntering(true);
    invalidateAuthStatus();
    onCreatedAndEnter(createdTeam);
    reset();
    onOpenChange(false);
  };

  const selectedPolicyMeta = POLICY_OPTIONS.find((p) => p.value === joinPolicy);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent widthClass="max-w-[520px]" className="overflow-visible">
        {step === "details" ? (
          <form onSubmit={(e) => void handleCreate(e)} className="flex flex-col min-h-0">
            <DialogHeader>
              <DialogTitle>Create a new team</DialogTitle>
              <DialogDescription>
                Teams isolate workspaces, databases, tunnels, and API collections. You become the
                team owner.
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-col gap-16 py-16 overflow-visible">
              {error && <FormMessage>{error}</FormMessage>}

              <div className="flex flex-col gap-6">
                <label htmlFor="create-team-name" className="text-label-strong text-primary">
                  Team name
                </label>
                <Input
                  id="create-team-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Platform QA"
                  autoFocus
                  required
                />
              </div>

              <div className="flex flex-col gap-6">
                <label htmlFor="create-team-desc" className="text-label-strong text-primary">
                  Description <span className="font-normal text-secondary">(optional)</span>
                </label>
                <Input
                  id="create-team-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What does this team work on?"
                />
              </div>

              <div className="flex flex-col gap-8">
                <span className="text-label-strong text-primary">Who can join</span>
                <DropdownMenu className="block w-full">
                  <DropdownMenuTrigger
                    render={
                      <Button variant="outline" className="w-full justify-between">
                        <span className="flex items-center gap-8">
                          {selectedPolicyMeta && (
                            <selectedPolicyMeta.icon className="size-15 text-secondary" />
                          )}
                          <span>{selectedPolicyMeta?.label ?? "Select policy"}</span>
                        </span>
                        <ChevronsUpDown className="size-14 text-secondary" />
                      </Button>
                    }
                  />
                  <DropdownMenuContent className="min-w-56 w-full">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Select Join Policy</DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={joinPolicy}
                        onValueChange={(v) => {
                          if (v === "open" || v === "request" || v === "invite_only") {
                            setJoinPolicy(v);
                          }
                        }}
                      >
                        {POLICY_OPTIONS.map((opt) => {
                          const Icon = opt.icon;
                          return (
                            <DropdownMenuRadioItem key={opt.value} value={opt.value}>
                              <Icon />
                              {opt.label}
                            </DropdownMenuRadioItem>
                          );
                        })}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
                {selectedPolicyMeta && (
                  <p className="text-caption text-secondary">{selectedPolicyMeta.hint}</p>
                )}
              </div>

              {joinPolicy !== "invite_only" && (
                <div className="flex flex-col gap-6">
                  <label htmlFor="create-team-domains" className="text-label-strong text-primary">
                    Allowed email domains{" "}
                    <span className="font-normal text-secondary">(optional)</span>
                  </label>
                  <Input
                    id="create-team-domains"
                    value={allowedDomains}
                    onChange={(e) => setAllowedDomains(e.target.value)}
                    placeholder="acme.com, corp.org"
                  />
                </div>
              )}
            </div>

            <DialogFooter>
              <Button variant="outline" size="md" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" size="md" disabled={creating || !name.trim()}>
                {creating && <Loader2 className="size-14 animate-spin" />}
                <span>{creating ? "Creating…" : "Create team"}</span>
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="flex flex-col min-h-0">
            <DialogHeader>
              <div className="flex items-center gap-8">
                <Badge variant="sage">Created</Badge>
                <DialogTitle>{createdTeam?.name}</DialogTitle>
              </div>
              <DialogDescription>
                Optionally generate invite links for your teammates now, or skip straight to your
                workspace.
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-col gap-16 py-16 overflow-y-auto">
              {error && <FormMessage>{error}</FormMessage>}

              <div className="flex flex-col gap-8 rounded-control border border-line bg-subtle/40 p-12">
                <div className="flex flex-col gap-8 sm:flex-row">
                  <Input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="teammate@company.com"
                    className="flex-1"
                    aria-label="Teammate email"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as InviteRole)}
                    aria-label="Invite role"
                    className="h-32 rounded-control border border-line bg-canvas px-10 text-caption text-primary outline-none focus:border-line-focus"
                  >
                    <option value="member">Member</option>
                    <option value="editor">Editor</option>
                    <option value="owner">Owner</option>
                  </select>
                </div>

                <div className="flex items-center gap-8 flex-wrap">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={inviting || !inviteEmail.trim()}
                    onClick={() => void handleCreateInvite(false)}
                  >
                    {inviting ? (
                      <Loader2 className="size-13 animate-spin" />
                    ) : (
                      <Mail className="size-13" />
                    )}
                    <span>Invite by email</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={inviting}
                    onClick={() => void handleCreateInvite(true)}
                  >
                    <Link2 className="size-13" />
                    <span>Create shareable link</span>
                  </Button>
                </div>
              </div>

              {invites.length > 0 && (
                <div className="flex flex-col gap-8">
                  <span className="text-eyebrow uppercase text-secondary">
                    Invite links ({invites.length})
                  </span>
                  <div className="divide-y divide-line rounded-control border border-line bg-canvas">
                    {invites.map((inv) => (
                      <div
                        key={inv.id}
                        className="flex items-center justify-between gap-10 px-12 py-10"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-6">
                            <span className="truncate text-caption font-medium text-primary">
                              {inv.email ?? "Anyone with link"}
                            </span>
                            <Badge variant="secondary" className="capitalize">
                              {inv.role}
                            </Badge>
                          </div>
                          <p className="truncate font-mono text-[11px] text-secondary mt-2">
                            {inv.url}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => handleCopy(inv)}
                        >
                          {copiedId === inv.id ? (
                            <Check className="size-12 text-emerald-500" />
                          ) : (
                            <Copy className="size-12" />
                          )}
                          <span>{copiedId === inv.id ? "Copied" : "Copy"}</span>
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <DialogFooter>
              <Button variant="ghost" size="md" onClick={handleEnter}>
                Skip for now
              </Button>
              <Button size="md" onClick={handleEnter} disabled={entering}>
                <span>Open workspace</span>
                <ArrowRight className="size-14" />
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
