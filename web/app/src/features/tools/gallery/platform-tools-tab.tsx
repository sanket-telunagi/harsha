import {
  Activity,
  BookOpen,
  Clock,
  Database,
  Flag,
  Gauge,
  Plus,
  Route,
  Send,
  Zap,
} from "lucide-react";

import type React from "react";
import { useMemo } from "react";
import { BUILTIN_WIDGET_CATALOG } from "../registry";

export interface PlatformToolsTabProps {
  searchQuery?: string;
  onAddToCustomTool: (widgetId: string) => void;
}

const EXTENDED_PLATFORM_TOOLS = [
  ...BUILTIN_WIDGET_CATALOG,
  {
    widgetId: "platform.api-studio",
    name: "API Studio & OpenAPI Mock",
    title: "API Studio",
    category: "api" as const,
    description:
      "Interactive OpenAPI documentation, request runner, mock endpoints, and k6 script generator.",
    icon: "zap",
    defaultConfig: {},
    inputPorts: [],
    outputPorts: [],
  },
  {
    widgetId: "platform.workbook",
    name: "Private Database Workbook",
    title: "Database Workbook",
    category: "database" as const,
    description:
      "In-browser ephemeral SQLite, DuckDB, and MSSQL database explorer with SQL editor.",
    icon: "database",
    defaultConfig: {},
    inputPorts: [],
    outputPorts: [],
  },
  {
    widgetId: "platform.loadtest",
    name: "Distributed Load Tester",
    title: "Distributed Load Tester",
    category: "monitoring" as const,
    description:
      "Execute and orchestrate k6 load-testing runs across workers with real-time telemetry metrics.",
    icon: "gauge",
    defaultConfig: {},
    inputPorts: [],
    outputPorts: [],
  },
];

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  database: Database,
  send: Send,
  activity: Activity,
  clock: Clock,
  zap: Zap,
  book: BookOpen,
  route: Route,
  gauge: Gauge,
  flag: Flag,
};

export function PlatformToolsTab({ searchQuery = "", onAddToCustomTool }: PlatformToolsTabProps) {
  const items = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return EXTENDED_PLATFORM_TOOLS;
    return EXTENDED_PLATFORM_TOOLS.filter(
      (tool) =>
        tool.name.toLowerCase().includes(q) ||
        tool.description.toLowerCase().includes(q) ||
        tool.widgetId.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q),
    );
  }, [searchQuery]);

  return (
    <div
      data-testid="platform-tools-grid"
      className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-16"
    >
      {items.map((tool) => {
        const IconComponent = ICON_MAP[tool.icon] || Database;
        return (
          <div
            key={tool.widgetId}
            data-testid={`platform-tool-${tool.widgetId}`}
            className="flex flex-col justify-between p-16 rounded-xl border border-border bg-card hover:border-line-selected/50 transition"
          >
            <div>
              <div className="flex items-start justify-between gap-12 mb-12">
                <div className="flex items-center gap-10">
                  <div className="size-34 rounded-lg bg-subtle border border-line text-foreground flex items-center justify-center shrink-0">
                    <IconComponent className="size-16" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-sm leading-tight text-foreground">
                      {tool.name}
                    </h3>
                    <span className="text-[11px] uppercase font-mono tracking-wider text-muted-foreground">
                      {tool.category}
                    </span>
                  </div>
                </div>
              </div>

              <p className="text-xs text-muted-foreground line-clamp-3 mb-16 leading-relaxed">
                {tool.description}
              </p>
            </div>

            <div className="pt-12 border-t border-border/60 flex items-center justify-between gap-8">
              <span className="text-[11px] text-muted-foreground font-mono truncate">
                {tool.widgetId}
              </span>

              <button
                type="button"
                onClick={() => onAddToCustomTool(tool.widgetId)}
                data-testid={`add-to-custom-tool-${tool.widgetId}`}
                className="inline-flex items-center gap-6 h-30 px-12 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium text-foreground transition shrink-0 cursor-pointer"
              >
                <Plus className="size-12" />
                Add to Custom Tool
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default PlatformToolsTab;
