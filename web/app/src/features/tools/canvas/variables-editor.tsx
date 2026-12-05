import { AlertCircle, Eye, EyeOff, KeyRound, Lock, Plus, Trash2 } from "lucide-react";
import type React from "react";
import { useState } from "react";
import type { VariableDefinition, VariableType } from "../ast";

export interface VariablesEditorProps {
  variables: Record<string, VariableDefinition>;
  variableValues?: Record<string, any>;
  /** Secrets with a stored value. The server never sends secret values back. */
  configuredSecrets?: string[];
  onChange: (
    variables: Record<string, VariableDefinition>,
    variableValues: Record<string, any>,
  ) => void;
}

export function VariablesEditor({
  variables = {},
  variableValues = {},
  configuredSecrets = [],
  onChange,
}: VariablesEditorProps) {
  const [newKey, setNewKey] = useState("");
  const [newType, setNewType] = useState<VariableType>("string");
  const [newDescription, setNewDescription] = useState("");
  const [newDefault, setNewDefault] = useState("");
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const key = newKey.trim();
    if (!key) return;

    const updatedDefs: Record<string, VariableDefinition> = {
      ...variables,
      [key]: {
        type: newType,
        description: newDescription.trim() || undefined,
        defaultValue: newDefault
          ? newType === "number"
            ? Number(newDefault)
            : newDefault
          : undefined,
        required: false,
      },
    };

    const updatedVals = { ...variableValues };
    if (newDefault) {
      updatedVals[key] = newType === "number" ? Number(newDefault) : newDefault;
    }

    onChange(updatedDefs, updatedVals);
    setNewKey("");
    setNewDescription("");
    setNewDefault("");
  };

  const handleDelete = (key: string) => {
    const updatedDefs = { ...variables };
    delete updatedDefs[key];
    // The server keeps values that are not sent; null removes the stored value.
    const updatedVals = { ...variableValues, [key]: null };
    onChange(updatedDefs, updatedVals);
  };

  const handleValueChange = (key: string, val: string) => {
    const def = variables[key];
    const typedVal = def?.type === "number" ? (val === "" ? "" : Number(val)) : val;
    const updatedVals = {
      ...variableValues,
      [key]: typedVal,
    };
    onChange(variables, updatedVals);
  };

  const toggleShowSecret = (key: string) => {
    setShowSecrets((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const varEntries = Object.entries(variables);

  return (
    <div
      data-testid="variables-editor"
      className="p-16 flex flex-col gap-20 overflow-y-auto h-full"
    >
      <div className="pb-12 border-b border-border">
        <div className="flex items-center gap-8">
          <KeyRound className="size-14 text-primary" />
          <span className="text-xs font-semibold text-foreground">Variables & Secrets Vault</span>
        </div>
        <p className="text-[11px] text-muted-foreground mt-4 leading-relaxed">
          Declare parameters and encrypted secrets accessible across widgets via{" "}
          <code className="text-primary font-mono">$vars.&lt;name&gt;</code>. Secrets are
          hardware-encrypted at rest with AES-256-GCM.
        </p>
      </div>

      {/* Add New Variable Form */}
      <form
        onSubmit={handleAdd}
        className="p-12 rounded-lg border border-border bg-card/60 flex flex-col gap-10"
      >
        <span className="text-[11px] font-semibold text-foreground uppercase tracking-wider">
          Declare Variable
        </span>

        <div className="flex items-center gap-8">
          <input
            type="text"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            placeholder="Variable key (e.g. api_token)"
            required
            className="flex-1 h-30 px-8 text-xs font-mono rounded border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
          />

          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value as VariableType)}
            className="h-30 px-6 text-xs rounded border border-input bg-background focus:outline-none"
          >
            <option value="string">String</option>
            <option value="secret">Secret 🔒</option>
            <option value="number">Number</option>
            <option value="boolean">Boolean</option>
          </select>
        </div>

        <input
          type="text"
          value={newDescription}
          onChange={(e) => setNewDescription(e.target.value)}
          placeholder="Optional description"
          className="h-28 px-8 text-[11px] rounded border border-input bg-background focus:outline-none"
        />

        <div className="flex items-center justify-between gap-8 pt-4">
          <input
            type={newType === "secret" ? "password" : "text"}
            value={newDefault}
            onChange={(e) => setNewDefault(e.target.value)}
            placeholder="Default / initial value"
            className="flex-1 h-28 px-8 text-[11px] font-mono rounded border border-input bg-background focus:outline-none"
          />

          <button
            type="submit"
            disabled={!newKey.trim()}
            className="inline-flex items-center gap-4 h-28 px-10 rounded bg-secondary text-secondary-foreground text-xs font-semibold hover:bg-primary hover:text-primary-foreground disabled:opacity-50 transition"
          >
            <Plus className="size-12" />
            Add
          </button>
        </div>
      </form>

      {/* Variables List */}
      <div className="flex flex-col gap-10">
        <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
          Configured Variables ({varEntries.length})
        </span>

        {varEntries.length === 0 ? (
          <div className="text-xs text-muted-foreground/70 py-16 text-center border border-dashed border-border rounded-lg">
            No variables configured yet.
          </div>
        ) : (
          <div className="flex flex-col gap-10">
            {varEntries.map(([key, def]) => {
              const isSecret = def.type === "secret";
              const isVisible = showSecrets[key] ?? false;
              const val = variableValues[key] ?? def.defaultValue ?? "";
              const secretStored = isSecret && configuredSecrets.includes(key);

              return (
                <div
                  key={key}
                  className="p-10 rounded-lg border border-border bg-card/60 flex flex-col gap-8"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-6">
                      {isSecret && <Lock className="size-12 text-amber-500" />}
                      <span className="font-mono text-xs font-semibold text-foreground">{key}</span>
                      <span className="text-[10px] px-6 py-1 rounded bg-muted text-muted-foreground uppercase font-mono">
                        {def.type}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDelete(key)}
                      title="Remove variable"
                      className="p-2 text-muted-foreground hover:text-destructive transition"
                    >
                      <Trash2 className="size-12" />
                    </button>
                  </div>

                  {def.description && (
                    <p className="text-[11px] text-muted-foreground">{def.description}</p>
                  )}

                  <div className="flex items-center gap-6">
                    <input
                      type={isSecret && !isVisible ? "password" : "text"}
                      value={String(val)}
                      onChange={(e) => handleValueChange(key, e.target.value)}
                      placeholder={
                        secretStored ? "Stored. Type a new value to replace it." : "Enter value..."
                      }
                      className="flex-1 h-28 px-8 text-xs font-mono rounded border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                    />

                    {isSecret && (
                      <button
                        type="button"
                        onClick={() => toggleShowSecret(key)}
                        className="p-6 rounded hover:bg-muted text-muted-foreground"
                      >
                        {isVisible ? <EyeOff className="size-12" /> : <Eye className="size-12" />}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default VariablesEditor;
