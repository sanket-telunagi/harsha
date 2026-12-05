/**
 * openui-tool-runner.tsx
 * Dynamic OpenUI Lang Runner for Custom Tools.
 * Renders generative tool layouts without hand-coded widget entries in registry.ts.
 */

import { useNavigate } from "@tanstack/react-router";
import React from "react";
import type { UiHandlers } from "@/features/ai/generative-ui";
import { OpenUIRenderer } from "@/features/ai/openui-renderer";

export type OpenUIToolRunnerProps = {
  script: string;
  className?: string;
  onExecuteAction?: (prompt: string) => void;
};

export function OpenUIToolRunner({ script, className, onExecuteAction }: OpenUIToolRunnerProps) {
  const navigate = useNavigate();

  const handlers: UiHandlers = React.useMemo(() => {
    return {
      onPrompt: (prompt: string) => {
        if (onExecuteAction) {
          onExecuteAction(prompt);
        } else {
          console.log(`[OpenUIToolRunner] Action prompt dispatched:`, prompt);
        }
      },
      onNavigate: (path: string) => {
        void navigate({ to: path as any });
      },
    };
  }, [navigate, onExecuteAction]);

  return (
    <div className={className ?? "w-full max-w-1200 mx-auto space-y-16"}>
      <OpenUIRenderer ui={script} mode="present" handlers={handlers} />
    </div>
  );
}
