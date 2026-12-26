import type { EnvironmentView, ProjectFileView, ProjectView } from "../api";

/**
 * Trigger a browser download for a plain-text file (script, JSON manifest, CSV, etc.).
 */
export function downloadTextFile(
  filename: string,
  content: string,
  mime = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Export a single script or data file from the workspace.
 */
export function exportSingleFile(path: string, content: string): void {
  const name = path.split("/").pop() ?? "script.js";
  const lower = name.toLowerCase();
  const mime = lower.endsWith(".json")
    ? "application/json;charset=utf-8"
    : lower.endsWith(".csv")
      ? "text/csv;charset=utf-8"
      : "text/javascript;charset=utf-8";
  downloadTextFile(name, content, mime);
}

/**
 * Export an entire project bundle as a portable, secret-redacted JSON manifest.
 * Secret values are strictly stripped so bundles are safe to share or commit.
 */
export function buildProjectBundle(params: {
  project: ProjectView;
  files: Array<{ meta: ProjectFileView; content: string }>;
  environments: EnvironmentView[];
}): string {
  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    project: {
      name: params.project.name,
      description: params.project.description,
    },
    files: params.files.map(({ meta, content }) => ({
      path: meta.path,
      kind: meta.kind,
      content,
    })),
    environments: params.environments.map((env) => ({
      name: env.name,
      variables: env.variables.map((v) => ({
        key: v.key,
        secret: v.secret,
        // Never leak secret values into exported project bundles.
        value: v.secret ? "" : v.value,
      })),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function slugifyFilename(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "loadtest-project"
  );
}
