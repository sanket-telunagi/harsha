import { Theme } from "@astryxdesign/core/theme";
import { useCallback, useEffect, useRef, useState } from "react";
import { defaultThemeSlug, themes } from "@/astryx-themes";
import { useDarkMode } from "@/lib/use-dark-mode";
import { AppLayout } from "@/shell/app-layout";
import { IdeWorkspace, type IdeWorkspaceHandle } from "./ide-workspace";
import { IdeShellNav } from "./shell-nav";
import {
  type IdeFile,
  loadStoredIdeFiles,
  normalizeWorkspacePath,
  persistIdeFiles,
  resetStoredIdeFiles,
} from "./workspace-files";

export function IdeScreen() {
  const dark = useDarkMode();
  const workspaceRef = useRef<IdeWorkspaceHandle | null>(null);

  const [files, setFiles] = useState<IdeFile[]>(() => loadStoredIdeFiles());
  const [openTabPaths, setOpenTabPaths] = useState<string[]>(() => [
    "src/components/Counter.tsx",
    "src/utils/playground.ts",
    "README.md",
  ]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>("src/components/Counter.tsx");
  const [showExplorer, setShowExplorer] = useState(true);
  const [showInspector, setShowInspector] = useState(true);
  const [showTerminal, setShowTerminal] = useState(true);

  useEffect(() => {
    persistIdeFiles(files);
  }, [files]);

  const handleSelectFile = useCallback((path: string) => {
    setOpenTabPaths((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setActiveFilePath(path);
  }, []);

  const handleCloseTab = useCallback(
    (path: string) => {
      setOpenTabPaths((prev) => {
        const next = prev.filter((p) => p !== path);
        if (activeFilePath === path) {
          const idx = prev.indexOf(path);
          const fallback = next[Math.min(idx, next.length - 1)] ?? null;
          setActiveFilePath(fallback);
        }
        return next;
      });
    },
    [activeFilePath],
  );

  const handleCloseOtherTabs = useCallback((path: string) => {
    setOpenTabPaths([path]);
    setActiveFilePath(path);
  }, []);

  const handleUpdateFileContent = useCallback((path: string, content: string) => {
    setFiles((prev) =>
      prev.map((f) => (f.path === path ? { ...f, content, lastModified: "Edited" } : f)),
    );
  }, []);

  const handleSaveFile = useCallback((path: string) => {
    setFiles((prev) =>
      prev.map((f) =>
        f.path === path ? { ...f, savedContent: f.content, lastModified: "Just now" } : f,
      ),
    );
  }, []);

  const handleSaveAllFiles = useCallback(() => {
    setFiles((prev) =>
      prev.map((f) =>
        f.content !== f.savedContent
          ? { ...f, savedContent: f.content, lastModified: "Just now" }
          : f,
      ),
    );
  }, []);

  const handleCreateFile = useCallback(
    (rawPath: string): { ok: boolean; error?: string } => {
      const normalized = normalizeWorkspacePath(rawPath);
      if (!normalized || normalized.endsWith("/")) {
        return { ok: false, error: "Enter a valid file path (e.g. src/utils/helper.ts)." };
      }
      if (files.some((f) => f.path === normalized)) {
        return { ok: false, error: `File '${normalized}' already exists.` };
      }
      const name = normalized.split("/").pop() ?? normalized;
      const starter =
        normalized.endsWith(".ts") || normalized.endsWith(".tsx")
          ? `// ${normalized}\nexport function hello(name: string) {\n  return \`Hello, \${name}!\`;\n}\n\nconsole.log(hello("Harsha"));\n`
          : normalized.endsWith(".json")
            ? `{\n  "name": "${name}"\n}\n`
            : "";

      const created: IdeFile = {
        id: normalized,
        path: normalized,
        name,
        content: starter,
        savedContent: starter,
        lastModified: "Just now",
      };
      setFiles((prev) => [...prev, created]);
      setOpenTabPaths((prev) => [...prev, normalized]);
      setActiveFilePath(normalized);
      return { ok: true };
    },
    [files],
  );

  const handleDeleteFile = useCallback(
    (path: string) => {
      setFiles((prev) => prev.filter((f) => f.path !== path));
      handleCloseTab(path);
    },
    [handleCloseTab],
  );

  const handleResetWorkspace = useCallback(() => {
    const fresh = resetStoredIdeFiles();
    setFiles(fresh);
    setOpenTabPaths(["src/components/Counter.tsx", "src/utils/playground.ts", "README.md"]);
    setActiveFilePath("src/components/Counter.tsx");
  }, []);

  const handleToggleZen = useCallback(() => {
    const anyOpen = showExplorer || showInspector || showTerminal;
    setShowExplorer(!anyOpen);
    setShowInspector(!anyOpen);
    setShowTerminal(!anyOpen);
  }, [showExplorer, showInspector, showTerminal]);

  return (
    <AppLayout flush>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Theme theme={themes[defaultThemeSlug]} mode={dark ? "dark" : "light"}>
          <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
            <IdeShellNav
              files={files}
              activeFilePath={activeFilePath}
              showExplorer={showExplorer}
              onSelectFile={(path) => {
                if (workspaceRef.current) {
                  workspaceRef.current.openFile(path);
                } else {
                  handleSelectFile(path);
                }
              }}
              onAction={(actionId) => workspaceRef.current?.handleAction(actionId)}
            >
              <IdeWorkspace
                ref={workspaceRef}
                files={files}
                openTabPaths={openTabPaths}
                activeFilePath={activeFilePath}
                showInspector={showInspector}
                showTerminal={showTerminal}
                onSelectFile={handleSelectFile}
                onCloseTab={handleCloseTab}
                onCloseOtherTabs={handleCloseOtherTabs}
                onUpdateFileContent={handleUpdateFileContent}
                onSaveFile={handleSaveFile}
                onSaveAllFiles={handleSaveAllFiles}
                onCreateFile={handleCreateFile}
                onDeleteFile={handleDeleteFile}
                onResetWorkspace={handleResetWorkspace}
                onToggleExplorer={() => setShowExplorer((v) => !v)}
                onToggleInspector={() => setShowInspector((v) => !v)}
                onToggleTerminal={() => setShowTerminal((v) => !v)}
                onToggleZen={handleToggleZen}
              />
            </IdeShellNav>
          </div>
        </Theme>
      </div>
    </AppLayout>
  );
}
