import { ClipboardPaste, FileUp, Globe } from "lucide-react";
import { useEffect, useState } from "react";
import { ErrorText, fieldClass, primaryButton, StudioDialog, secondaryButton } from "./dialog";
import { downloadSource, type ImportResult, interpretSource, MAX_SOURCE_CHARS } from "./importer";

type Mode = "url" | "file" | "paste";

const MODES: { id: Mode; label: string; Icon: typeof Globe }[] = [
  { id: "url", label: "From URL", Icon: Globe },
  { id: "file", label: "From file", Icon: FileUp },
  { id: "paste", label: "Paste", Icon: ClipboardPaste },
];

export interface ImportDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onImport: (result: ImportResult) => Promise<void>;
}

export function ImportDialog({ isOpen, onOpenChange, onImport }: ImportDialogProps) {
  const [mode, setMode] = useState<Mode>("url");
  const [url, setUrl] = useState("");
  const [pasted, setPasted] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isOpen) return;
    setMode("url");
    setUrl("");
    setPasted("");
    setFile(null);
    setPreview(null);
    setError(null);
    setBusy(false);
  }, [isOpen]);

  const analyse = async () => {
    setError(null);
    setPreview(null);
    setBusy(true);
    try {
      if (mode === "url") {
        const target = url.trim();
        if (!/^https?:\/\//i.test(target)) throw new Error("Enter an http:// or https:// URL.");
        setPreview(interpretSource(await downloadSource(target), target, new URL(target).hostname));
      } else if (mode === "file") {
        if (!file) throw new Error("Choose a file.");
        if (file.size > MAX_SOURCE_CHARS) throw new Error("The file is larger than 4 MB.");
        setPreview(interpretSource(await file.text(), null, file.name.replace(/\.[^.]+$/, "")));
      } else {
        setPreview(interpretSource(pasted, null, "Pasted document"));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read the document.");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (close: () => void) => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      await onImport(preview);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import the document.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="Import"
      description="OpenAPI 3.x or Swagger 2.0 (JSON or YAML), Postman collections v2.x, and Postman environments."
      widthClass="max-w-560"
    >
      {(close) => (
        <div className="flex flex-col gap-12">
          <div
            role="tablist"
            aria-label="Import source"
            className="flex gap-4 rounded-control bg-subtle/60 p-4"
          >
            {MODES.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={mode === id}
                onClick={() => {
                  setMode(id);
                  setPreview(null);
                  setError(null);
                }}
                className={`inline-flex h-32 flex-1 items-center justify-center gap-6 rounded-control text-label focus-visible:outline-2 focus-visible:outline-line-focus ${mode === id ? "border border-line bg-canvas text-primary" : "border border-transparent text-secondary hover:text-primary"}`}
              >
                <Icon aria-hidden="true" className="size-14" />
                {label}
              </button>
            ))}
          </div>

          {mode === "url" && (
            <div>
              <label htmlFor="api-import-url" className="mb-6 block text-label text-primary">
                Document URL
              </label>
              <input
                id="api-import-url"
                type="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://api.example.com/openapi.json"
                className={fieldClass}
              />
              <p className="mt-6 text-caption text-secondary">
                Downloaded by the Tester server, so private and internal addresses follow the same
                rules as requests.
              </p>
            </div>
          )}

          {mode === "file" && (
            <div>
              <label htmlFor="api-import-file" className="mb-6 block text-label text-primary">
                File
              </label>
              <input
                id="api-import-file"
                type="file"
                accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                className="block w-full text-caption text-secondary file:mr-12 file:h-32 file:rounded-control file:border file:border-line file:bg-canvas file:px-10 file:text-label file:text-primary"
              />
            </div>
          )}

          {mode === "paste" && (
            <div>
              <label htmlFor="api-import-paste" className="mb-6 block text-label text-primary">
                JSON or YAML
              </label>
              <textarea
                id="api-import-paste"
                value={pasted}
                onChange={(event) => setPasted(event.target.value)}
                spellCheck={false}
                rows={12}
                className="w-full rounded-input border border-line bg-field p-10 font-mono text-caption text-primary outline-none focus:border-line-focus focus:ring-1 focus:ring-line-focus"
              />
            </div>
          )}

          {error && <ErrorText>{error}</ErrorText>}

          {preview && (
            <div
              className="rounded-control border border-line bg-subtle/40 p-12"
              aria-live="polite"
            >
              <p className="text-label-strong text-primary">
                {preview.document?.title ?? preview.environments[0]?.name}
              </p>
              <p className="mt-2 text-caption text-secondary">{preview.summary}</p>
              {preview.document && Object.keys(preview.document.scripts).length > 0 && (
                <p className="mt-2 text-caption text-secondary">
                  {Object.keys(preview.document.scripts).length} request(s) have scripts.
                </p>
              )}
              {preview.environments.length > 0 && preview.document && (
                <p className="mt-2 text-caption text-secondary">
                  Adds environment{preview.environments.length === 1 ? "" : "s"}:{" "}
                  {preview.environments.map((environment) => environment.name).join(", ")}.
                </p>
              )}
              {preview.warnings.length > 0 && (
                <ul className="mt-8 list-disc pl-16 text-caption text-secondary">
                  {preview.warnings.slice(0, 8).map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                  {preview.warnings.length > 8 && <li>…and {preview.warnings.length - 8} more.</li>}
                </ul>
              )}
            </div>
          )}

          <div className="flex justify-end gap-8">
            <button type="button" onClick={close} className={secondaryButton}>
              Cancel
            </button>
            {preview ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void confirm(close)}
                className={primaryButton}
              >
                {busy ? "Importing…" : "Import"}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void analyse()}
                className={primaryButton}
              >
                {busy ? "Reading…" : "Continue"}
              </button>
            )}
          </div>
        </div>
      )}
    </StudioDialog>
  );
}
