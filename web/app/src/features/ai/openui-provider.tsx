/**
 * openui-provider.tsx
 * Context provider and hooks for OpenUI Generative UI in Tester.
 */

import React, { createContext, type ReactNode, useContext, useMemo } from "react";
import { testerOpenUILibrary } from "./openui-library";

export type OpenUIContextValue = {
  instructions: string;
  catalog: typeof testerOpenUILibrary;
};

const OpenUIContext = createContext<OpenUIContextValue | null>(null);

export function OpenUIProvider({ children }: { children: ReactNode }) {
  const value = useMemo<OpenUIContextValue>(() => {
    return {
      instructions: testerOpenUILibrary.prompt(),
      catalog: testerOpenUILibrary,
    };
  }, []);

  return <OpenUIContext.Provider value={value}>{children}</OpenUIContext.Provider>;
}

export function useOpenUI(): OpenUIContextValue {
  const ctx = useContext(OpenUIContext);
  if (!ctx) {
    return {
      instructions: testerOpenUILibrary.prompt(),
      catalog: testerOpenUILibrary,
    };
  }
  return ctx;
}
