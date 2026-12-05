import { useEffect, useState } from "react";
import type { ActionSpec, JsonSchema } from "../api";

export interface ActionSpecsEditorProps {
  /** Callable actions of the saved script. */
  actions: string[];
  specs: ActionSpec[];
  onChange: (specs: ActionSpec[]) => void;
}

function SchemaField({
  value,
  onChange,
  testId,
}: {
  value: JsonSchema | undefined;
  onChange: (schema: JsonSchema | undefined) => void;
  testId: string;
}) {
  const [text, setText] = useState(value ? JSON.stringify(value, null, 2) : "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setText(value ? JSON.stringify(value, null, 2) : "");
  }, [value]);

  const commit = () => {
    if (!text.trim()) {
      setError(null);
      onChange(undefined);
      return;
    }
    try {
      const parsed = JSON.parse(text);
      if (parsed?.type !== "object") throw new Error('Schema must have "type": "object".');
      setError(null);
      onChange(parsed);
    } catch (err: any) {
      setError(err?.message ?? "Invalid JSON");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        rows={4}
        placeholder='{"type": "object", "properties": {"namespace": {"type": "string"}}, "required": ["namespace"]}'
        data-testid={testId}
        className="w-full font-mono text-[11px] p-6 rounded border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
      />
      {error && <span className="text-[11px] text-destructive">{error}</span>}
    </div>
  );
}

/** Per-action description, parameter schema, and MCP exposure. */
export function ActionSpecsEditor({ actions, specs, onChange }: ActionSpecsEditorProps) {
  if (actions.length === 0) return null;
  const specFor = (name: string): ActionSpec => specs.find((s) => s.name === name) ?? { name };
  const put = (name: string, patch: Partial<ActionSpec>) => {
    const next = { ...specFor(name), ...patch, name };
    const others = specs.filter((s) => s.name !== name);
    onChange([...others, next].sort((a, b) => actions.indexOf(a.name) - actions.indexOf(b.name)));
  };

  return (
    <div
      data-testid="action-specs"
      className="flex flex-col gap-8 text-xs bg-muted/20 p-8 rounded-lg border border-border/60"
    >
      <span className="font-medium text-foreground">Actions</span>
      <span className="text-[11px] text-muted-foreground">
        Describe each action. The parameter schema becomes the Action Button form; actions exposed
        to MCP can be called by agents that have the tools.execute scope, as the calling user.
      </span>
      {actions.map((name) => {
        const spec = specFor(name);
        return (
          <details key={name} className="rounded border border-border/60 bg-background/60 p-6">
            <summary className="cursor-pointer font-mono text-[11px] text-foreground flex items-center gap-8">
              {name}
              {spec.mcp && (
                <span className="text-[10px] px-4 rounded bg-primary/10 text-primary">MCP</span>
              )}
            </summary>
            <div className="flex flex-col gap-6 pt-6">
              <input
                value={spec.description ?? ""}
                onChange={(e) => put(name, { description: e.target.value })}
                placeholder="What this action does"
                data-testid={`action-description-${name}`}
                className="h-26 px-6 text-[11px] rounded border border-input bg-background focus:outline-none"
              />
              <div className="flex flex-wrap gap-12 text-[11px] text-muted-foreground">
                <label className="inline-flex items-center gap-4">
                  <input
                    type="checkbox"
                    checked={Boolean(spec.mcp)}
                    onChange={(e) => put(name, { mcp: e.target.checked })}
                    data-testid={`action-mcp-${name}`}
                  />
                  Expose to MCP
                </label>
                <label className="inline-flex items-center gap-4">
                  <input
                    type="checkbox"
                    checked={spec.readOnly ?? true}
                    onChange={(e) => put(name, { readOnly: e.target.checked })}
                  />
                  Read-only
                </label>
                <label className="inline-flex items-center gap-4">
                  <input
                    type="checkbox"
                    checked={Boolean(spec.destructive)}
                    onChange={(e) => put(name, { destructive: e.target.checked })}
                  />
                  Destructive (asks to confirm)
                </label>
              </div>
              <span className="text-[11px] text-muted-foreground">Parameters (JSON Schema)</span>
              <SchemaField
                value={spec.inputSchema}
                onChange={(schema) => put(name, { inputSchema: schema ?? {} })}
                testId={`action-schema-${name}`}
              />
            </div>
          </details>
        );
      })}
    </div>
  );
}
