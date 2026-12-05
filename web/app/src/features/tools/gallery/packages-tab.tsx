import { Bot, Download, Package, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { fetchToolCatalog, installToolPackage, type PackageSummary } from "../api";
import { type PackageCapabilities, PackageConsentModal } from "./package-consent-modal";

function capabilitiesFromSummary(pkg: PackageSummary): PackageCapabilities {
  return {
    id: pkg.id,
    version: pkg.version,
    name: pkg.name,
    description: pkg.description,
    scopes: pkg.scopes,
    actions: pkg.actions,
    mcpActions: pkg.mcpActions,
    secrets: Object.entries(pkg.variables ?? {})
      .filter(([, def]) => def?.type === "secret")
      .map(([key]) => key),
  };
}

export interface PackagesTabProps {
  searchQuery?: string;
  onInstalled: (toolId: string) => void;
}

/** In-tree tool packages (`tools/<id>/tool.json`) that can be installed as private tools. */
export function PackagesTab({ searchQuery = "", onInstalled }: PackagesTabProps) {
  const [packages, setPackages] = useState<PackageSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [pending, setPending] = useState<PackageSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setIsLoading(true);
    try {
      setPackages(await fetchToolCatalog());
    } catch (err: any) {
      toast.error(`Failed to load packages: ${err?.message || "Unknown error"}`);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return packages;
    return packages.filter(
      (pkg) =>
        pkg.name.toLowerCase().includes(q) ||
        pkg.description.toLowerCase().includes(q) ||
        pkg.scopes.some((s) => s.toLowerCase().includes(q)),
    );
  }, [packages, searchQuery]);

  const install = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const created = await installToolPackage(pending.id);
      toast.success(`${pending.name} installed`);
      setPending(null);
      onInstalled(created.id);
    } catch (err: any) {
      toast.error(`Install failed: ${err?.message || "Unknown error"}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="packages-tab" className="flex flex-col gap-16">
      <div className="flex items-center justify-between gap-12">
        <p className="text-xs text-muted-foreground">
          Installable templates from <span className="font-mono text-foreground">tools/</span>.
          Installing creates a private copy you can inspect and customize.
        </p>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-6 h-32 px-12 rounded-md border border-border bg-card hover:bg-muted text-xs font-medium text-foreground transition shrink-0"
        >
          <RefreshCw className="size-12" /> Refresh
        </button>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-16 animate-pulse">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-160 rounded-xl border border-border bg-muted/20" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-48 px-24 border border-dashed border-border rounded-xl text-center bg-card/50">
          <Package className="size-24 text-muted-foreground/60 mb-8" />
          <p className="text-xs font-medium text-foreground">
            {packages.length === 0 ? "No packages found." : `No packages match "${searchQuery}".`}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-16">
          {filtered.map((pkg) => (
            <div
              key={pkg.id}
              data-testid={`package-card-${pkg.id}`}
              className="flex flex-col gap-12 p-16 rounded-xl border border-border bg-card hover:border-line-selected/50 transition"
            >
              <div className="flex items-start justify-between gap-8">
                <div className="flex items-center gap-10">
                  <div className="size-32 rounded-lg bg-subtle border border-line text-foreground flex items-center justify-center shrink-0">
                    <Package className="size-16" />
                  </div>
                  <span className="font-semibold text-sm text-foreground">{pkg.name}</span>
                </div>
                <span className="text-[11px] font-mono text-muted-foreground">v{pkg.version}</span>
              </div>

              <p className="text-xs text-muted-foreground leading-relaxed flex-1">
                {pkg.description}
              </p>

              {(pkg.scopes.length > 0 || pkg.mcpActions.length > 0) && (
                <div className="flex flex-wrap gap-6">
                  {pkg.scopes.map((scope) => (
                    <span
                      key={scope}
                      className="text-[11px] font-mono px-6 py-2 rounded-md bg-subtle text-muted-foreground border border-line"
                    >
                      {scope}
                    </span>
                  ))}
                  {pkg.mcpActions.length > 0 && (
                    <span className="inline-flex items-center gap-4 text-[11px] font-medium px-6 py-2 rounded-md bg-accent-soft text-accent-primary border border-accent-primary/20">
                      <Bot className="size-11" /> MCP
                    </span>
                  )}
                </div>
              )}

              <div className="pt-12 border-t border-border/60 flex justify-end">
                <button
                  type="button"
                  onClick={() => setPending(pkg)}
                  data-testid={`install-package-${pkg.id}`}
                  className="inline-flex items-center justify-center gap-6 h-32 px-14 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition cursor-pointer"
                >
                  <Download className="size-12" /> Install Copy
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <PackageConsentModal
        capabilities={pending ? capabilitiesFromSummary(pending) : null}
        busy={busy}
        onConfirm={() => void install()}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
