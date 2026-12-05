import { ArrowRight, KeyRound, Server, ShieldCheck, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { HopView } from "./api";

export function HopChainView({
  hops,
  targetSummary,
  interactive = false,
  onHopClick,
}: {
  hops:
    | HopView[]
    | Array<{ position: number; host: string; port: number; username: string; authMethod: string }>;
  targetSummary?: string | { host: string; port: number; protocol: string };
  interactive?: boolean;
  onHopClick?: (position: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-6 font-mono text-caption">
      {/* Origin node */}
      <span className="inline-flex items-center gap-6 rounded-control border border-line bg-subtle px-8 py-4 text-secondary">
        <Server aria-hidden="true" className="size-13 text-secondary" />
        <span className="font-sans font-medium text-primary">Tester</span>
      </span>

      {/* Hops */}
      {hops.map((hop, idx) => (
        <span key={hop.position || idx} className="flex items-center gap-6">
          <ArrowRight aria-hidden="true" className="size-12 text-secondary/60" />
          <button
            type="button"
            disabled={!interactive}
            onClick={() => onHopClick?.(hop.position)}
            className={`inline-flex items-center gap-6 rounded-control border border-line px-8 py-4 transition-colors ${
              interactive
                ? "cursor-pointer bg-canvas hover:bg-subtle hover:border-line-focus text-primary"
                : "bg-canvas text-primary"
            }`}
          >
            <Terminal aria-hidden="true" className="size-13 text-secondary" />
            <span className="font-semibold text-primary">Hop {hop.position}</span>
            <span className="text-secondary">
              {hop.username}@{hop.host}:{hop.port}
            </span>
            <Badge variant="outline" className="text-[10px] uppercase font-sans">
              {hop.authMethod === "key" ? "SSH Key" : hop.authMethod}
            </Badge>
          </button>
        </span>
      ))}

      {/* Target Destination Node if provided */}
      {targetSummary && (
        <span className="flex items-center gap-6">
          <ArrowRight aria-hidden="true" className="size-12 text-secondary/60" />
          <span className="inline-flex items-center gap-6 rounded-control border border-[#10b981]/30 bg-[#10b981]/10 px-8 py-4 text-[#047857]">
            <ShieldCheck aria-hidden="true" className="size-13" />
            <span className="font-sans font-medium">
              {typeof targetSummary === "string"
                ? targetSummary
                : `${targetSummary.protocol.toUpperCase()} · ${targetSummary.host}:${targetSummary.port}`}
            </span>
          </span>
        </span>
      )}
    </div>
  );
}
