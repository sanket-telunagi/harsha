import { Check, Copy, Database, Lock, Share2, ShieldCheck, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { get } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { connectionsApi, type WorkbookConnection } from "@/features/databases/api";
import { ShareConnectionDialog } from "@/features/databases/share-connection-dialog";

const ENGINE_BADGE_VARIANT: Record<string, "cyan" | "amber" | "sage" | "lavender" | "blush"> = {
  postgres: "cyan",
  mysql: "sage",
  mariadb: "sage",
  oracle: "amber",
  mssql: "lavender",
  couchbase: "blush",
};

export interface ConnectionsDrawerProps {
  pinnedIds: string[];
  isOpen: boolean;
}

export function ConnectionsDrawer({ pinnedIds, isOpen }: ConnectionsDrawerProps) {
  const [connections, setConnections] = useState<WorkbookConnection[]>([]);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sharingConn, setSharingConn] = useState<WorkbookConnection | null>(null);

  const loadConnections = async () => {
    setLoading(true);
    try {
      const res = await get<{ connections: WorkbookConnection[] }>(connectionsApi.base);
      setConnections(res.connections);
    } catch {
      setConnections([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void loadConnections();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const copySnippet = async (conn: WorkbookConnection) => {
    const snippet = [
      `db = tester.connections.get(${JSON.stringify(conn.name)})`,
      `df = db.sql("SELECT 1 AS ok")`,
    ].join("\n");
    await navigator.clipboard.writeText(snippet);
    setCopiedId(conn.id);
    toast.success(`Copied snippet for ${conn.name}`);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const pinnedSet = new Set(pinnedIds);

  return (
    <>
      <aside className="w-280 shrink-0 border-l border-line bg-field/70 flex flex-col overflow-hidden">
        <div className="px-12 py-10 border-b border-line flex items-center justify-between">
          <div className="flex items-center gap-6">
            <Database className="size-14 text-sky-600 dark:text-sky-400" />
            <span className="text-xs font-semibold text-primary">
              Connections ({connections.length})
            </span>
          </div>
          <Badge variant="sage">
            <ShieldCheck className="size-11" />
            Zero-secret
          </Badge>
        </div>

        <div className="p-10 text-[11px] text-secondary border-b border-line/60 bg-subtle/40">
          Use <code className="font-mono text-indigo-600 dark:text-indigo-400">import tester</code>{" "}
          inside cells. Queries route through your Harsha token and respect each connection&apos;s
          sharing &amp; RBAC.
        </div>

        <div className="flex-1 overflow-y-auto p-10 space-y-8">
          {loading ? (
            <div className="text-xs text-secondary py-12 text-center">Loading connections...</div>
          ) : connections.length === 0 ? (
            <div className="text-xs text-secondary py-12 text-center border border-dashed border-line rounded-control">
              No accessible connections yet.
            </div>
          ) : (
            connections.map((conn) => {
              const isPinned = pinnedSet.has(conn.id);
              const isTeam = conn.visibility === "team";
              const isReadonly = !conn.isOwner && conn.teamAccess === "query";
              return (
                <div
                  key={conn.id}
                  className="rounded-control border border-line bg-canvas p-10 flex flex-col gap-6"
                >
                  <div className="flex items-start justify-between gap-6">
                    <div className="min-w-0">
                      <div className="flex items-center gap-6">
                        <span className="text-xs font-semibold text-primary truncate">
                          {conn.name}
                        </span>
                        {isPinned && (
                          <span className="text-[11px] px-4 py-1 rounded bg-primary/10 text-primary font-medium">
                            Pinned
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-secondary uppercase mt-4 flex items-center gap-6">
                        <Badge variant={ENGINE_BADGE_VARIANT[conn.engine] ?? "secondary"}>
                          {conn.engine}
                        </Badge>
                        <span className="inline-flex items-center gap-3 normal-case">
                          {isTeam ? (
                            <>
                              <Users className="size-10 text-sky-600 dark:text-sky-400" />
                              Team ({conn.teamAccess === "write" ? "R/W" : "Read-only"})
                            </>
                          ) : (
                            <>
                              <Lock className="size-10 text-amber-600 dark:text-amber-400" />
                              Private
                            </>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>

                  {isReadonly && (
                    <div className="text-[11px] text-emerald-500">
                      Read-only enforced by connection share policy
                    </div>
                  )}

                  <div className="flex items-center gap-6 pt-2">
                    <button
                      type="button"
                      onClick={() => void copySnippet(conn)}
                      className="flex-1 h-26 px-8 rounded-control border border-line bg-surface hover:bg-subtle text-[11px] font-medium text-primary flex items-center justify-center gap-5 transition-colors"
                    >
                      {copiedId === conn.id ? (
                        <Check className="size-12 text-emerald-500" />
                      ) : (
                        <Copy className="size-12" />
                      )}
                      {copiedId === conn.id ? "Copied" : "Copy SDK"}
                    </button>
                    {conn.isOwner && (
                      <button
                        type="button"
                        onClick={() => setSharingConn(conn)}
                        title="Share connection with team"
                        className="h-26 px-8 rounded-control border border-line bg-surface hover:bg-subtle text-[11px] font-medium text-secondary hover:text-primary flex items-center gap-4 transition-colors"
                      >
                        <Share2 className="size-12" />
                        Share
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      <ShareConnectionDialog
        connection={sharingConn}
        isOpen={sharingConn !== null}
        onOpenChange={(open) => {
          if (!open) setSharingConn(null);
        }}
        onSaved={(updated) => {
          setConnections((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
        }}
      />
    </>
  );
}
