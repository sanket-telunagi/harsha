import { type Diagnostic, linter } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import type { EnvironmentView, ProjectFileView } from "../api";
import { analyzeK6Script } from "../lib/script-intel";

export interface K6LintContextData {
  currentPath: string;
  isScenario: boolean;
  activeEnvironment: EnvironmentView | null;
  projectFiles: ProjectFileView[];
}

export function createK6Linter(getData: () => K6LintContextData): Extension {
  return linter(
    (view) => {
      const data = getData();
      const source = view.state.doc.toString();
      const envKeys = new Set((data.activeEnvironment?.variables ?? []).map((v) => v.key));
      const issues = analyzeK6Script(source, {
        currentPath: data.currentPath,
        isScenario: data.isScenario,
        envKeys,
        projectFiles: data.projectFiles,
      });

      const docLen = view.state.doc.length;
      return issues
        .filter((item) => item.from <= docLen)
        .map(
          (item): Diagnostic => ({
            from: Math.max(0, Math.min(item.from, docLen)),
            to: Math.max(0, Math.min(item.to, docLen)),
            severity: item.severity,
            message: item.message,
            source: "k6",
          }),
        );
    },
    { delay: 450 },
  );
}
