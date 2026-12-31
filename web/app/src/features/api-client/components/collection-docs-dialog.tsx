import { BookOpen, Download, Loader2 } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { OpenApiObject } from "@/features/api-studio/documents";
import { useDarkMode } from "@/lib/use-dark-mode";
import { apiClient, type CollectionDetail, type RequestDetail } from "../api";
import {
  downloadTextFile,
  exportOpenApiCollection,
  exportOpenApiYaml,
  safeExportFilename,
} from "../export-service";

const LazyScalarReference = lazy(() =>
  import("@/features/api-studio/scalar-reference").then((m) => ({ default: m.ScalarReference })),
);

const NOOP_PLUGIN = () => ({
  name: "harsha-api-client-docs",
  extensions: [],
});

export function CollectionDocsDialog({
  detail,
  onClose,
}: {
  detail: CollectionDetail | null;
  onClose: () => void;
}) {
  const dark = useDarkMode();
  const [requests, setRequests] = useState<RequestDetail[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!detail) {
      setRequests(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setRequests(null);
    setError(null);
    const load = async () => {
      try {
        const items = await Promise.all(
          detail.requests.map((summary) => apiClient.getRequest(summary.id)),
        );
        if (!cancelled) setRequests(items);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load collection requests.");
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [detail]);

  const spec = useMemo(() => {
    if (!detail || !requests) return null;
    return exportOpenApiCollection(detail, requests);
  }, [detail, requests]);

  const handleDownloadJson = () => {
    if (!detail || !spec) return;
    downloadTextFile(
      `${safeExportFilename(detail.summary.name)}.openapi.json`,
      JSON.stringify(spec, null, 2),
      "application/json",
    );
  };

  const handleDownloadYaml = () => {
    if (!detail || !requests) return;
    downloadTextFile(
      `${safeExportFilename(detail.summary.name)}.openapi.yaml`,
      exportOpenApiYaml(detail, requests),
      "application/yaml",
    );
  };

  return (
    <Dialog open={detail !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        widthClass="max-w-[1180px]"
        className="h-[min(88vh,860px)] flex flex-col gap-0 p-0 overflow-hidden"
      >
        <DialogHeader className="flex flex-row items-center justify-between gap-12 px-20 py-14 pr-56 border-b border-line shrink-0">
          <div className="min-w-0">
            <DialogTitle className="flex items-center gap-8 text-base">
              <BookOpen className="size-15 text-secondary" />
              <span className="truncate">{detail?.summary.name ?? "Collection"} — API Docs</span>
            </DialogTitle>
            <DialogDescription className="mt-2">
              Live OpenAPI 3.0 reference generated from this collection.
            </DialogDescription>
          </div>
          <div className="flex shrink-0 items-center gap-6">
            <Button
              variant="outline"
              size="xs"
              disabled={!spec}
              onClick={handleDownloadJson}
              className="gap-5"
            >
              <Download className="size-12" />
              OpenAPI JSON
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={!requests}
              onClick={handleDownloadYaml}
              className="gap-5"
            >
              <Download className="size-12" />
              OpenAPI YAML
            </Button>
          </div>
        </DialogHeader>
        <div className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-canvas">
          {error ? (
            <div className="flex h-full items-center justify-center p-24 text-sm text-error">
              {error}
            </div>
          ) : !spec ? (
            <div className="flex h-full items-center justify-center gap-8 p-24 text-sm text-secondary">
              <Loader2 className="size-16 animate-spin" />
              Generating OpenAPI documentation…
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center gap-8 p-24 text-sm text-secondary">
                  <Loader2 className="size-16 animate-spin" />
                  Loading API Reference viewer…
                </div>
              }
            >
              <LazyScalarReference
                key={`${detail?.summary.id}:${detail?.summary.revision}:${dark ? "d" : "l"}`}
                content={spec as unknown as OpenApiObject}
                dark={dark}
                customFetch={fetch}
                plugin={NOOP_PLUGIN}
              />
            </Suspense>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
