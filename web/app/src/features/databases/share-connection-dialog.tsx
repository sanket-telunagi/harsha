import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { put } from "@/api/client";
import { Action, DialogShell, ErrorLine, Field, Select } from "@/features/tunnels/controls";
import { connectionsApi, type WorkbookConnection } from "./api";

export interface ShareConnectionDialogProps {
  connection: WorkbookConnection | null;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (conn: WorkbookConnection) => void;
}

export function ShareConnectionDialog({
  connection,
  isOpen,
  onOpenChange,
  onSaved,
}: ShareConnectionDialogProps) {
  if (!connection) return null;

  const [visibility, setVisibility] = useState<"private" | "team">(
    connection.visibility === "team" ? "team" : "team",
  );
  const [teamAccess, setTeamAccess] = useState<"query" | "write">(
    connection.teamAccess === "write" ? "write" : "query",
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const res = await put<{ connection: WorkbookConnection }>(
        connectionsApi.sharing(connection.id),
        {
          visibility,
          teamAccess: visibility === "team" ? teamAccess : "none",
        },
      );
      onSaved(res.connection);
      onOpenChange(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update connection sharing.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DialogShell
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={`Share Connection: ${connection.name}`}
      description="Control team access to this database connection. By default, shared connections are read-only."
      width="max-w-480"
    >
      <form onSubmit={handleSave} className="flex flex-col gap-16 pt-12">
        <ErrorLine>{error}</ErrorLine>

        <Field label="Sharing Scope">
          <Select
            value={visibility}
            onChange={(val) => setVisibility(val as "private" | "team")}
            options={[
              { value: "team", label: "Team (Share with active team)" },
              { value: "private", label: "Private (Only you)" },
            ]}
          />
        </Field>

        {visibility === "team" && (
          <div className="flex flex-col gap-12 rounded-control border border-line bg-subtle/20 p-12">
            <Field label="Team Access Level">
              <Select
                value={teamAccess}
                onChange={(val) => setTeamAccess(val as "query" | "write")}
                options={[
                  {
                    value: "query",
                    label: "Read-only (Recommended) - Query & schema only",
                  },
                  {
                    value: "write",
                    label: "Read & Write - Execute mutation statements",
                  },
                ]}
              />
            </Field>

            <div className="flex items-start gap-8 text-[11px] text-secondary">
              <ShieldCheck className="size-14 shrink-0 text-emerald-500 mt-1" />
              <span>
                {teamAccess === "query"
                  ? "Read-only mode enforces safe execution: teammates can browse schemas and run SELECT queries, but mutations (INSERT, UPDATE, DELETE, DROP) are blocked."
                  : "Teammates can execute mutation statements. Connection credentials and secrets remain sealed and cannot be modified."}
              </span>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-10 pt-8 border-t border-line/60">
          <Action tone="ghost" onPress={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Action>
          <Action tone="primary" type="submit" disabled={submitting}>
            {submitting ? "Saving..." : "Save Sharing"}
          </Action>
        </div>
      </form>
    </DialogShell>
  );
}
