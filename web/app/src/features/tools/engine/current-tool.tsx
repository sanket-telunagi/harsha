import type React from "react";
import { createContext, useContext } from "react";
import type { ActionSpec } from "../api";

/** The saved tool whose layout is being rendered; connector widgets run its actions. */
export interface CurrentTool {
  toolId: string;
  /** Callable action names of the saved script. */
  actions: string[];
  /** Action metadata (forms, descriptions) from `backendScript.actions`. */
  actionSpecs: ActionSpec[];
}

const CurrentToolContext = createContext<CurrentTool | null>(null);

export function CurrentToolProvider({
  tool,
  children,
}: {
  tool: CurrentTool | null;
  children: React.ReactNode;
}) {
  return <CurrentToolContext.Provider value={tool}>{children}</CurrentToolContext.Provider>;
}

/** Null outside a saved tool (gallery previews, palette demos). */
export function useCurrentTool(): CurrentTool | null {
  return useContext(CurrentToolContext);
}

export function currentToolFrom(tool: {
  id: string;
  actions?: string[];
  backendScript?: { actions?: ActionSpec[] } | null;
}): CurrentTool {
  return {
    toolId: tool.id,
    actions: tool.actions ?? [],
    actionSpecs: tool.backendScript?.actions ?? [],
  };
}
