import { Database, Lock, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { get } from "@/api/client";
import { connectionsApi, type WorkbookConnection } from "@/features/databases/api";
import { Action, DialogShell, ErrorLine, Field } from "@/features/tunnels/controls";
import {
  type NotebookDetail,
  type NotebookTeamAccess,
  type NotebookTemplate,
  type NotebookVisibility,
  notebooksApi,
} from "./api";

export interface CreateNotebookDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  hasTeam: boolean;
  onCreated: (notebook: NotebookDetail) => void;
}

export function CreateNotebookDialog({
  isOpen,
  onOpenChange,
  hasTeam,
  onCreated,
}: CreateNotebookDialogProps) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [template, setTemplate] = useState<NotebookTemplate>("connections");
  const [visibility, setVisibility] = useState<NotebookVisibility>("private");
  const [teamAccess, setTeamAccess] = useState<NotebookTeamAccess>("run");
  const [connections, setConnections] = useState<WorkbookConnection[]>([]);
  const [selectedConns, setSelectedConns] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTitle("");
    setDescription("");
    setTemplate("connections");
    setVisibility("private");
    setTeamAccess("run");
    setSelectedConns([]);
    setError(null);
    void get<{ connections: WorkbookConnection[] }>(connectionsApi.base)
      .then((res) => setConnections(res.connections))
      .catch(() => setConnections([]));
  }, [isOpen]);

  const toggleConn = (id: string) => {
    setSelectedConns((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Enter a notebook title.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await notebooksApi.create({
        title: title.trim(),
        description: description.trim(),
        template,
        visibility,
        teamAccess: visibility === "team" ? teamAccess : "none",
        pinnedConnectionIds: selectedConns,
      });
      onCreated(created);
      onOpenChange(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to create notebook.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DialogShell
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="New Marimo Notebook"
      description="Stored as a pure reactive Python (.py) file in Harsha notebook storage."
      width="max-w-520"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-14 pt-12">
        <ErrorLine>{error}</ErrorLine>

        <Field label="Title">
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Customer Churn Diagnostics"
            className="w-full h-34 px-10 text-xs rounded-control border border-line bg-canvas text-primary focus:outline-none focus:border-line-focus"
          />
        </Field>

        <Field label="Description (optional)">
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What this notebook analyzes or automates"
            className="w-full h-34 px-10 text-xs rounded-control border border-line bg-canvas text-primary focus:outline-none focus:border-line-focus"
          />
        </Field>

        <Field label="Starter Template">
          <select
            value={template}
            onChange={(e) => setTemplate(e.target.value as NotebookTemplate)}
            className="w-full h-34 px-10 text-xs rounded-control border border-line bg-canvas text-primary"
          >
            <option value="connections">
              Shared Connections Starter (tester.connections + reactive table)
            </option>
            <option value="analytics">Reactive Analytics App (connection picker + slider)</option>
            <option value="tool_app">Interactive Tool App (form + tabs + tester.tools)</option>
            <option value="blank">Blank Marimo Notebook</option>
          </select>
        </Field>

        {hasTeam && (
          <div className="grid grid-cols-2 gap-10">
            <Field label="Initial Visibility">
              <div className="flex gap-6">
                <button
                  type="button"
                  onClick={() => setVisibility("private")}
                  className={`flex-1 h-34 px-10 rounded-control border text-xs font-medium flex items-center justify-center gap-6 transition-colors ${
                    visibility === "private"
                      ? "border-line-focus bg-subtle text-primary"
                      : "border-line bg-canvas text-secondary"
                  }`}
                >
                  <Lock className="size-13" />
                  Private
                </button>
                <button
                  type="button"
                  onClick={() => setVisibility("team")}
                  className={`flex-1 h-34 px-10 rounded-control border text-xs font-medium flex items-center justify-center gap-6 transition-colors ${
                    visibility === "team"
                      ? "border-line-focus bg-subtle text-primary"
                      : "border-line bg-canvas text-secondary"
                  }`}
                >
                  <Users className="size-13" />
                  Team
                </button>
              </div>
            </Field>

            {visibility === "team" && (
              <Field label="Team Permission">
                <select
                  value={teamAccess}
                  onChange={(e) => setTeamAccess(e.target.value as NotebookTeamAccess)}
                  className="w-full h-34 px-10 text-xs rounded-control border border-line bg-canvas text-primary"
                >
                  <option value="run">Team can run (App)</option>
                  <option value="editors_edit">Editors edit · Members run</option>
                  <option value="edit">Team can edit (Code)</option>
                </select>
              </Field>
            )}
          </div>
        )}

        {connections.length > 0 && (
          <Field label="Pin Accessible Connections (optional)">
            <div className="max-h-120 overflow-y-auto rounded-control border border-line bg-canvas divide-y divide-line/60">
              {connections.map((conn) => {
                const checked = selectedConns.includes(conn.id);
                return (
                  <label
                    key={conn.id}
                    className="flex items-center justify-between px-10 py-6 text-xs cursor-pointer hover:bg-subtle/40"
                  >
                    <span className="flex items-center gap-8 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleConn(conn.id)}
                      />
                      <Database className="size-13 text-secondary shrink-0" />
                      <span className="font-medium text-primary truncate">{conn.name}</span>
                      <span className="text-[10px] uppercase text-secondary">{conn.engine}</span>
                    </span>
                    <span className="text-[10px] px-6 py-1 rounded bg-subtle text-secondary shrink-0">
                      {conn.visibility === "team"
                        ? conn.teamAccess === "write"
                          ? "Team · R/W"
                          : "Team · Read"
                        : "Private"}
                    </span>
                  </label>
                );
              })}
            </div>
          </Field>
        )}

        <div className="flex items-center justify-end gap-10 pt-8 border-t border-line/60">
          <Action tone="ghost" onPress={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Action>
          <Action tone="primary" type="submit" disabled={submitting}>
            {submitting ? "Creating..." : "Create Notebook"}
          </Action>
        </div>
      </form>
    </DialogShell>
  );
}
