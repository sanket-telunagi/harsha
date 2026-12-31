import { randomUUID } from "@/lib/utils";
import { Eye, EyeOff, Lock, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { Environment, EnvironmentVariable } from "./api";
import {
  dangerButton,
  ErrorText,
  fieldClass,
  primaryButton,
  quietButton,
  StudioDialog,
  secondaryButton,
} from "./dialog";

export const MAX_ENVIRONMENTS = 20;
export const MAX_VARIABLES = 200;
const VARIABLE_KEY = /^[A-Za-z0-9_.-]{1,128}$/;

export function validateEnvironments(environments: Environment[]): string | null {
  if (environments.length > MAX_ENVIRONMENTS)
    return `A workspace can have at most ${MAX_ENVIRONMENTS} environments.`;
  const names = new Set<string>();
  for (const environment of environments) {
    const name = environment.name.trim();
    if (!name || name.length > 80) return "Environment names must be 1–80 characters.";
    if (names.has(name.toLowerCase())) return `There are two environments called "${name}".`;
    names.add(name.toLowerCase());
    if (environment.variables.length > MAX_VARIABLES)
      return `"${name}" has more than ${MAX_VARIABLES} variables.`;
    const keys = new Set<string>();
    for (const variable of environment.variables) {
      if (!VARIABLE_KEY.test(variable.key)) {
        return `"${variable.key || "(empty)"}" in "${name}" isn't a valid name. Use letters, digits, dot, dash and underscore.`;
      }
      if (keys.has(variable.key)) return `"${variable.key}" appears twice in "${name}".`;
      keys.add(variable.key);
      if (variable.value.length > 16 * 1024)
        return `The value of "${variable.key}" is larger than 16 KB.`;
    }
  }
  return null;
}

function newEnvironment(index: number): Environment {
  return {
    id: randomUUID().replaceAll("-", "").slice(0, 16),
    name: index === 0 ? "Development" : `Environment ${index + 1}`,
    color: null,
    variables: [{ key: "baseUrl", value: "", secret: false, enabled: true }],
  };
}

export interface EnvironmentsDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  environments: Environment[];
  /** Editors change definitions; viewers may only fill in their own secret values. */
  canEdit: boolean;
  activeId: string | null;
  sessionValues: Record<string, Record<string, string>>;
  onClearSession: (environmentId: string) => void;
  onSave: (environments: Environment[]) => Promise<void>;
}

export function EnvironmentsDialog({
  isOpen,
  onOpenChange,
  environments,
  canEdit,
  activeId,
  sessionValues,
  onClearSession,
  onSave,
}: EnvironmentsDialogProps) {
  const [draft, setDraft] = useState<Environment[]>(environments);
  const [selectedId, setSelectedId] = useState<string | null>(activeId);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setDraft(environments);
    setSelectedId(activeId ?? environments[0]?.id ?? null);
    setRevealed(new Set());
    setError(null);
  }, [isOpen, environments, activeId]);

  const selected = draft.find((environment) => environment.id === selectedId) ?? draft[0] ?? null;
  const session = selected ? (sessionValues[selected.id] ?? {}) : {};

  const updateSelected = (change: (environment: Environment) => Environment) => {
    if (!selected) return;
    setDraft((current) =>
      current.map((environment) =>
        environment.id === selected.id ? change(environment) : environment,
      ),
    );
  };
  const updateVariable = (index: number, patch: Partial<EnvironmentVariable>) =>
    updateSelected((environment) => ({
      ...environment,
      variables: environment.variables.map((variable, position) =>
        position === index ? { ...variable, ...patch } : variable,
      ),
    }));

  const save = async (close: () => void) => {
    const problem = validateEnvironments(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(draft.map((environment) => ({ ...environment, name: environment.name.trim() })));
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save environments.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="Environments"
      description={
        canEdit
          ? "Use variables as {{name}} in URLs, headers, parameters, bodies and auth. Secret values are encrypted and stored for you only; teammates set their own."
          : "You can view this workspace. Secret values you enter here are encrypted and stored for you only."
      }
      widthClass="max-w-880"
    >
      {(close) => (
        <div className="flex min-h-0 flex-col gap-12">
          <div className="flex min-h-320 gap-12">
            <nav
              aria-label="Environments"
              className="flex w-200 shrink-0 flex-col gap-4 border-r border-line pr-12"
            >
              {draft.map((environment) => (
                <button
                  key={environment.id}
                  type="button"
                  aria-current={environment.id === selected?.id ? "true" : undefined}
                  onClick={() => setSelectedId(environment.id)}
                  className={`flex h-32 items-center gap-8 rounded-control px-8 text-left text-label focus-visible:outline-2 focus-visible:outline-line-focus ${environment.id === selected?.id ? "bg-subtle text-primary" : "text-secondary hover:bg-subtle hover:text-primary"}`}
                >
                  <span
                    aria-hidden="true"
                    className="size-8 shrink-0 rounded-full border border-line"
                    style={{ background: environment.color ?? undefined }}
                  />
                  <span className="min-w-0 flex-1 truncate">{environment.name || "Untitled"}</span>
                  {environment.id === activeId && (
                    <span className="text-caption text-secondary">active</span>
                  )}
                </button>
              ))}
              {canEdit && (
                <button
                  type="button"
                  disabled={draft.length >= MAX_ENVIRONMENTS}
                  onClick={() => {
                    const created = newEnvironment(draft.length);
                    setDraft((current) => [...current, created]);
                    setSelectedId(created.id);
                  }}
                  className={quietButton}
                >
                  <Plus aria-hidden="true" className="size-14" />
                  New environment
                </button>
              )}
            </nav>

            {selected ? (
              <div className="flex min-w-0 flex-1 flex-col gap-12">
                <div className="flex items-end gap-8">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="api-env-name" className="mb-6 block text-label text-primary">
                      Name
                    </label>
                    <input
                      id="api-env-name"
                      value={selected.name}
                      disabled={!canEdit}
                      maxLength={80}
                      onChange={(event) =>
                        updateSelected((environment) => ({
                          ...environment,
                          name: event.target.value,
                        }))
                      }
                      className={fieldClass}
                    />
                  </div>
                  <label className="flex flex-col text-label text-primary">
                    <span className="mb-6">Color</span>
                    <input
                      type="color"
                      value={selected.color ?? "#8a8a8a"}
                      disabled={!canEdit}
                      onChange={(event) =>
                        updateSelected((environment) => ({
                          ...environment,
                          color: event.target.value,
                        }))
                      }
                      className="h-36 w-48 rounded-md border border-line bg-field p-2"
                    />
                  </label>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((current) =>
                          current.filter((environment) => environment.id !== selected.id),
                        );
                        setSelectedId(null);
                      }}
                      className={dangerButton}
                    >
                      <Trash2 aria-hidden="true" className="size-14" />
                      Delete
                    </button>
                  )}
                </div>

                <table className="w-full table-fixed border-collapse text-label">
                  <thead>
                    <tr className="border-b border-line text-left text-caption text-secondary">
                      <th scope="col" className="w-36 py-6 font-normal">
                        <span className="sr-only">Enabled</span>
                      </th>
                      <th scope="col" className="w-200 py-6 font-normal">
                        Variable
                      </th>
                      <th scope="col" className="py-6 font-normal">
                        Value
                      </th>
                      <th scope="col" className="w-72 py-6 font-normal">
                        Secret
                      </th>
                      <th scope="col" className="w-36 py-6 font-normal">
                        <span className="sr-only">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.variables.map((variable, index) => {
                      const revealKey = `${selected.id}:${index}`;
                      const shown = !variable.secret || revealed.has(revealKey);
                      const editableValue = canEdit || variable.secret;
                      const sessionValue = session[variable.key];
                      return (
                        <tr key={revealKey} className="border-b border-line align-top">
                          <td className="py-6">
                            <input
                              type="checkbox"
                              aria-label={`Enable ${variable.key || "variable"}`}
                              checked={variable.enabled}
                              disabled={!canEdit}
                              onChange={(event) =>
                                updateVariable(index, { enabled: event.target.checked })
                              }
                              className="mt-10 size-14"
                            />
                          </td>
                          <td className="py-6 pr-8">
                            <input
                              aria-label="Variable name"
                              value={variable.key}
                              disabled={!canEdit}
                              maxLength={128}
                              onChange={(event) =>
                                updateVariable(index, { key: event.target.value.trim() })
                              }
                              className={`${fieldClass} font-mono`}
                            />
                          </td>
                          <td className="py-6 pr-8">
                            <div className="flex gap-4">
                              <input
                                aria-label={`Value of ${variable.key || "variable"}`}
                                type={shown ? "text" : "password"}
                                autoComplete="off"
                                value={variable.value}
                                disabled={!editableValue}
                                placeholder={variable.secret ? "Your secret value" : ""}
                                onChange={(event) =>
                                  updateVariable(index, { value: event.target.value })
                                }
                                className={`${fieldClass} font-mono`}
                              />
                              {variable.secret && (
                                <button
                                  type="button"
                                  aria-label={shown ? "Hide value" : "Show value"}
                                  aria-pressed={shown}
                                  onClick={() =>
                                    setRevealed((current) => {
                                      const next = new Set(current);
                                      if (next.has(revealKey)) next.delete(revealKey);
                                      else next.add(revealKey);
                                      return next;
                                    })
                                  }
                                  className="inline-flex size-36 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
                                >
                                  {shown ? (
                                    <EyeOff aria-hidden="true" className="size-14" />
                                  ) : (
                                    <Eye aria-hidden="true" className="size-14" />
                                  )}
                                </button>
                              )}
                            </div>
                            {sessionValue !== undefined && sessionValue !== variable.value && (
                              <p className="mt-4 truncate text-caption text-secondary">
                                Set by a script this session:{" "}
                                <span className="font-mono">
                                  {variable.secret ? "••••••" : sessionValue}
                                </span>
                              </p>
                            )}
                          </td>
                          <td className="py-6">
                            <label className="mt-8 inline-flex items-center gap-6 text-caption text-secondary">
                              <input
                                type="checkbox"
                                checked={variable.secret}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateVariable(index, { secret: event.target.checked })
                                }
                                className="size-14"
                              />
                              <Lock aria-hidden="true" className="size-12" />
                              <span className="sr-only">Secret</span>
                            </label>
                          </td>
                          <td className="py-6">
                            {canEdit && (
                              <button
                                type="button"
                                aria-label={`Remove ${variable.key || "variable"}`}
                                onClick={() =>
                                  updateSelected((environment) => ({
                                    ...environment,
                                    variables: environment.variables.filter(
                                      (_, position) => position !== index,
                                    ),
                                  }))
                                }
                                className="inline-flex size-36 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-error focus-visible:outline-2 focus-visible:outline-line-focus"
                              >
                                <Trash2 aria-hidden="true" className="size-14" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <div className="flex items-center gap-8">
                  {canEdit && (
                    <button
                      type="button"
                      disabled={selected.variables.length >= MAX_VARIABLES}
                      onClick={() =>
                        updateSelected((environment) => ({
                          ...environment,
                          variables: [
                            ...environment.variables,
                            { key: "", value: "", secret: false, enabled: true },
                          ],
                        }))
                      }
                      className={quietButton}
                    >
                      <Plus aria-hidden="true" className="size-14" />
                      Add variable
                    </button>
                  )}
                  {Object.keys(session).length > 0 && (
                    <button
                      type="button"
                      onClick={() => onClearSession(selected.id)}
                      className={quietButton}
                    >
                      Clear values set by scripts
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="flex-1 py-24 text-center text-caption text-secondary">
                {canEdit
                  ? "Create an environment to define variables."
                  : "This workspace has no environments."}
              </p>
            )}
          </div>

          {error && <ErrorText>{error}</ErrorText>}

          <div className="flex justify-end gap-8">
            <button type="button" onClick={close} className={secondaryButton}>
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void save(close)}
              className={primaryButton}
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      )}
    </StudioDialog>
  );
}
