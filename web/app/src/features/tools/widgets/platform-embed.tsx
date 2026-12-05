import { useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, Database, ExternalLink, Gauge, Sparkles, Zap } from "lucide-react";
import type React from "react";
import type { WidgetInstanceNode } from "../ast";

export interface PlatformEmbedWidgetProps {
  node: WidgetInstanceNode;
}

const PLATFORM_CONFIG: Record<
  string,
  {
    title: string;
    description: string;
    route: string;
    icon: React.ComponentType<{ className?: string }>;
    accentColor: string;
    badge: string;
    features: string[];
  }
> = {
  "platform.api-studio": {
    title: "API Studio & OpenAPI Mock",
    description:
      "Interactive OpenAPI documentation, request runner, mock endpoints, and k6 script generator.",
    route: "/api-studio",
    icon: Zap,
    accentColor: "text-amber-500 bg-amber-500/10 border-amber-500/20",
    badge: "OpenAPI & Mock",
    features: ["OpenAPI 3.1 Spec Explorer", "SSRF-Guarded Proxy", "Request History & Auth"],
  },
  "platform.workbook": {
    title: "Database Workbook",
    description:
      "In-browser ephemeral SQLite, DuckDB, and MSSQL database explorer with SQL editor.",
    route: "/databases/workbook",
    icon: Database,
    accentColor: "text-blue-500 bg-blue-500/10 border-blue-500/20",
    badge: "Local-First SQL",
    features: ["Sub-millisecond APSW WAL", "Per-User Encryption", "CSV & Parquet Ingestion"],
  },
  "platform.loadtest": {
    title: "Distributed Load Tester",
    description:
      "Execute and orchestrate k6 load-testing runs across workers with real-time telemetry metrics.",
    route: "/load-testing",
    icon: Gauge,
    accentColor: "text-purple-500 bg-purple-500/10 border-purple-500/20",
    badge: "Distributed k6",
    features: ["Distributed Runner Nodes", "Live RTT Telemetry", "SLA & Bottleneck Reports"],
  },
};

export function PlatformEmbedWidget({ node }: PlatformEmbedWidgetProps) {
  const navigate = useNavigate();
  const cfg = PLATFORM_CONFIG[node.widgetId] || {
    title: node.title || node.widgetId,
    description: "Built-in platform service integration.",
    route: "/workspace",
    icon: Sparkles,
    accentColor: "text-primary bg-primary/10 border-primary/20",
    badge: "Platform Service",
    features: ["Native Workbench Module", "Team Access Scope", "Audit Logged"],
  };

  const IconComponent = cfg.icon;

  return (
    <div
      data-testid={`widget-${node.id}`}
      className="flex flex-col border border-border/80 rounded-xl bg-card text-card-foreground shadow-sm overflow-hidden"
    >
      <div className="flex items-center justify-between px-16 py-12 border-b border-border/60 bg-muted/30">
        <div className="flex items-center gap-10">
          <div
            className={`size-32 rounded-lg flex items-center justify-center border ${cfg.accentColor}`}
          >
            <IconComponent className="size-16" />
          </div>
          <div>
            <div className="flex items-center gap-8">
              <span className="font-semibold text-sm">{node.title || cfg.title}</span>
              <span className="text-[10px] uppercase font-mono px-6 py-1 rounded bg-muted text-muted-foreground">
                {cfg.badge}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate({ to: cfg.route as any })}
          className="inline-flex items-center gap-6 px-10 py-5 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium transition text-foreground"
        >
          Open App
          <ArrowUpRight className="size-12" />
        </button>
      </div>

      <div className="p-16 flex flex-col gap-12">
        <p className="text-xs text-muted-foreground leading-relaxed">{cfg.description}</p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-8 pt-6 border-t border-border/40">
          {cfg.features.map((feat, idx) => (
            <div
              key={idx}
              className="flex items-center gap-6 p-8 rounded-lg bg-muted/20 border border-border/40 text-[11px] text-muted-foreground"
            >
              <div className="size-6 rounded-full bg-primary/60 shrink-0" />
              <span>{feat}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default PlatformEmbedWidget;
