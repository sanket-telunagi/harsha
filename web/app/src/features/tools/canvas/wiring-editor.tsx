import { ArrowRight, CornerDownRight, GitBranch, Plus, Trash2 } from "lucide-react";
import React, { useMemo, useState } from "react";
import type { LayoutNode, VariableDefinition, WidgetInstanceNode } from "../ast";
import { getWidgetCatalogItem } from "../registry";

export interface WiringEditorProps {
  selectedNode: LayoutNode | null;
  onUpdateNode: (node: LayoutNode) => void;
  rootNode?: LayoutNode | null;
  variables?: Record<string, VariableDefinition>;
}

/** Walk the layout tree to discover state keys published by sibling widgets and filter bars. */
export function collectAvailableBindings(
  rootNode: LayoutNode | null | undefined,
  variables: Record<string, VariableDefinition> = {},
  excludeNodeId?: string,
): Array<{ expr: string; source: string }> {
  const seen = new Set<string>();
  const out: Array<{ expr: string; source: string }> = [];

  const push = (expr: string, source: string) => {
    const trimmed = expr.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push({ expr: trimmed, source });
  };

  for (const key of Object.keys(variables)) {
    push(`$vars.${key}`, `Vault: ${key}`);
  }

  const walk = (node: LayoutNode | null | undefined) => {
    if (!node) return;
    if (node.type === "container") {
      for (const child of node.children ?? []) walk(child);
      return;
    }
    if (node.id === excludeNodeId) return;
    const label = node.title || node.widgetId;
    for (const [port, path] of Object.entries(node.outputBindings ?? {})) {
      if (path) push(path, `${label} → ${port}`);
    }
    if (node.widgetId === "core.ui.filter-bar" && Array.isArray(node.config?.fields)) {
      for (const f of node.config.fields as Array<{ key?: string; label?: string }>) {
        if (f?.key) {
          push(`$state.${f.key}`, `${label}: ${f.label || f.key}`);
        }
      }
    }
  };

  walk(rootNode);
  return out;
}

export function WiringEditor({
  selectedNode,
  onUpdateNode,
  rootNode,
  variables,
}: WiringEditorProps) {
  const [newParamName, setNewParamName] = useState("");
  const suggestions = useMemo(
    () => collectAvailableBindings(rootNode, variables, selectedNode?.id),
    [rootNode, variables, selectedNode?.id],
  );

  if (!selectedNode || selectedNode.type !== "widget") {
    return (
      <div
        data-testid="wiring-editor-empty"
        className="flex flex-col items-center justify-center p-32 text-center text-muted-foreground h-full"
      >
        <GitBranch className="size-32 stroke-1 mb-10 text-muted-foreground/50" />
        <span className="text-xs font-medium">Select a widget to wire reactive bindings</span>
        <span className="text-[11px] text-muted-foreground/70 mt-4 max-w-240">
          Connect widget inputs to reactive state ($state, $vars) or route events to state
          variables.
        </span>
      </div>
    );
  }

  const widgetNode = selectedNode as WidgetInstanceNode;
  const catalogItem = getWidgetCatalogItem(widgetNode.widgetId);

  const inputBindings = widgetNode.inputBindings || {};
  const outputBindings = widgetNode.outputBindings || {};

  const handleUpdateInputBinding = (portName: string, expr: string) => {
    const updated = { ...inputBindings };
    if (!expr.trim()) {
      delete updated[portName];
    } else {
      updated[portName] = expr.trim();
    }
    onUpdateNode({
      ...widgetNode,
      inputBindings: updated,
    });
  };

  const handleUpdateOutputBinding = (portName: string, statePath: string) => {
    const updated = { ...outputBindings };
    if (!statePath.trim()) {
      delete updated[portName];
    } else {
      updated[portName] = statePath.trim();
    }
    onUpdateNode({
      ...widgetNode,
      outputBindings: updated,
    });
  };

  const dynamicParamPorts = Object.keys(inputBindings)
    .filter((k) => k.startsWith("parameters."))
    .map((k) => ({ name: k, type: "any", label: `Action parameter "${k.slice(11)}"` }));

  const allInputPorts = [...(catalogItem?.inputPorts ?? []), ...dynamicParamPorts];
  const supportsParameterBindings =
    widgetNode.widgetId === "core.connector.action-button" ||
    widgetNode.widgetId === "core.connector.stream-view";

  const handleAddParamBinding = () => {
    const clean = newParamName.trim().replace(/^parameters\./, "");
    if (!clean) return;
    handleUpdateInputBinding(`parameters.${clean}`, `$state.${clean}`);
    setNewParamName("");
  };

  return (
    <div data-testid="wiring-editor" className="p-16 flex flex-col gap-20 overflow-y-auto h-full">
      <div className="pb-12 border-b border-border">
        <div className="flex items-center gap-8">
          <GitBranch className="size-14 text-primary" />
          <span className="text-xs font-semibold text-foreground">Reactive Parameter Wiring</span>
        </div>
        <p className="text-[11px] text-muted-foreground mt-4">
          Connect inputs and outputs using <code className="text-primary font-mono">$state.*</code>{" "}
          or <code className="text-primary font-mono">$vars.*</code>
        </p>
      </div>

      {/* Discovered Bindings Helper */}
      {suggestions.length > 0 && (
        <div
          data-testid="wiring-suggestions"
          className="flex flex-col gap-6 p-10 rounded-lg border border-border/70 bg-muted/20"
        >
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Available State &amp; Vault Keys
          </span>
          <div className="flex flex-wrap gap-4">
            {suggestions.map((s) => (
              <span
                key={s.expr}
                title={s.source}
                className="text-[10px] font-mono px-6 py-2 rounded bg-background border border-border text-foreground"
              >
                {s.expr}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Input Bindings Section */}
      <div className="flex flex-col gap-10">
        <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
          Input Bindings (Parameters)
        </span>

        {allInputPorts.length > 0 ? (
          <div className="flex flex-col gap-8">
            {allInputPorts.map((port) => {
              const isDynamic = port.name.startsWith("parameters.");
              return (
                <div
                  key={port.name}
                  className="p-10 rounded-lg border border-border bg-card/60 flex flex-col gap-6"
                >
                  <div className="flex items-center justify-between gap-6">
                    <span className="text-xs font-mono font-medium text-foreground truncate">
                      {port.name}
                    </span>
                    <div className="flex items-center gap-4 shrink-0">
                      <span className="text-[10px] text-muted-foreground">{port.label}</span>
                      {isDynamic && (
                        <button
                          type="button"
                          onClick={() => handleUpdateInputBinding(port.name, "")}
                          className="p-2 text-muted-foreground hover:text-destructive"
                          title="Remove parameter binding"
                        >
                          <Trash2 className="size-11" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-6">
                    <CornerDownRight className="size-12 text-muted-foreground shrink-0" />
                    <input
                      type="text"
                      value={inputBindings[port.name] || ""}
                      onChange={(e) => handleUpdateInputBinding(port.name, e.target.value)}
                      placeholder="e.g. $state.selectedRow.url"
                      className="flex-1 h-30 px-8 text-xs font-mono rounded border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </div>
                  {suggestions.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value) handleUpdateInputBinding(port.name, e.target.value);
                      }}
                      className="h-24 px-6 text-[11px] font-mono rounded border border-border/70 bg-background text-muted-foreground"
                    >
                      <option value="">Quick-bind from sibling or vault...</option>
                      {suggestions.map((s) => (
                        <option key={s.expr} value={s.expr}>
                          {s.expr} ({s.source})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground italic">No input ports defined</span>
        )}

        {supportsParameterBindings && (
          <div className="flex items-center gap-6 pt-4">
            <input
              type="text"
              value={newParamName}
              onChange={(e) => setNewParamName(e.target.value)}
              placeholder="Add parameter name (e.g. pod)"
              className="flex-1 h-28 px-8 text-xs font-mono rounded border border-input bg-background"
            />
            <button
              type="button"
              onClick={handleAddParamBinding}
              className="inline-flex items-center gap-4 h-28 px-10 rounded border border-border bg-background hover:bg-muted text-[11px] font-medium"
            >
              <Plus className="size-11" /> Bind Param
            </button>
          </div>
        )}
      </div>

      {/* Output Bindings Section */}
      <div className="flex flex-col gap-10">
        <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
          Output Bindings (Events)
        </span>

        {catalogItem?.outputPorts && catalogItem.outputPorts.length > 0 ? (
          <div className="flex flex-col gap-8">
            {catalogItem.outputPorts.map((port) => (
              <div
                key={port.name}
                className="p-10 rounded-lg border border-border bg-card/60 flex flex-col gap-6"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-medium text-foreground">{port.name}</span>
                  <span className="text-[10px] text-muted-foreground">{port.label}</span>
                </div>
                <div className="flex items-center gap-6">
                  <ArrowRight className="size-12 text-muted-foreground shrink-0" />
                  <input
                    type="text"
                    value={outputBindings[port.name] || ""}
                    onChange={(e) => handleUpdateOutputBinding(port.name, e.target.value)}
                    placeholder="e.g. $state.selectedUser"
                    className="flex-1 h-30 px-8 text-xs font-mono rounded border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground italic">No output events emitted</span>
        )}
      </div>
    </div>
  );
}

export default WiringEditor;
