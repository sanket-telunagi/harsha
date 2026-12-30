import {
  Activity,
  AlertCircle,
  AlertOctagon,
  CheckSquare,
  ChevronsUpDown,
  CircleUser,
  Component,
  Folder,
  Layers,
  ListCollapse,
  Loader,
  Menu,
  MessageSquare,
  Minus,
  PanelRight,
  PanelTopOpen,
  Sliders,
  SlidersHorizontal,
  Square,
  SquarePlay,
  Table as TableIcon,
  Tag,
  TextCursorInput,
  ToggleLeft,
  ToggleRight,
} from "lucide-react";
import type * as React from "react";
import type { UIComponentPlugin } from "@/components/plugins/core/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  SquarePlay,
  Tag,
  TextCursorInput,
  ToggleLeft,
  SlidersHorizontal,
  CheckSquare,
  CircleUser,
  Loader,
  ToggleRight,
  Layers,
  Square,
  Minus,
  Sliders,
  ListCollapse,
  ChevronsUpDown,
  Folder,
  Table: TableIcon,
  AlertCircle,
  Activity,
  MessageSquare,
  PanelTopOpen,
  AlertOctagon,
  PanelRight,
  Menu,
};

export interface PreviewCardProps {
  plugin: UIComponentPlugin;
  isSelected: boolean;
  onSelect: (plugin: UIComponentPlugin) => void;
}

export function PreviewCard({ plugin, isSelected, onSelect }: PreviewCardProps) {
  const IconComponent = (plugin.icon && iconMap[plugin.icon]) || Component;

  const categoryColor: Record<
    string,
    "default" | "secondary" | "outline" | "good" | "info" | "purple"
  > = {
    primitive: "default",
    layout: "outline",
    form: "info",
    feedback: "purple",
    overlay: "secondary",
    navigation: "good",
    data: "outline",
    specialized: "purple",
  };

  return (
    <div
      onClick={() => onSelect(plugin)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(plugin);
        }
      }}
      className={cn(
        "group relative flex flex-col justify-between rounded-control border p-16 text-left transition-[color,background-color,border-color,opacity,transform] duration-150 cursor-pointer select-none",
        isSelected
          ? "border-action bg-subtle/80 ring-1 ring-action shadow-xs"
          : "border-line bg-card hover:border-action/40 hover:bg-subtle/40",
      )}
    >
      <div className="space-y-8">
        <div className="flex items-center justify-between gap-8">
          <div className="flex items-center gap-8">
            <span
              className={cn(
                "flex size-28 items-center justify-center rounded-control border transition-colors",
                isSelected
                  ? "border-action bg-action text-on-action"
                  : "border-line bg-subtle text-secondary group-hover:text-primary",
              )}
            >
              <IconComponent className="size-14" />
            </span>
            <div>
              <h4 className="text-label-strong font-semibold text-primary leading-tight">
                {plugin.name}
              </h4>
              <p className="text-[11px] font-mono text-secondary">{plugin.id}</p>
            </div>
          </div>
          <Badge
            variant={categoryColor[plugin.category] || "outline"}
            className="text-[11px] uppercase tracking-wider"
          >
            {plugin.category}
          </Badge>
        </div>

        <p className="text-caption text-secondary line-clamp-2 leading-relaxed">
          {plugin.description}
        </p>
      </div>

      <div className="mt-12 flex items-center justify-between border-t border-line/50 pt-8 text-footer text-secondary">
        <span className="font-mono text-[11px]">v{plugin.version}</span>
        <span className="text-[11px] font-medium group-hover:text-primary transition-colors">
          {plugin.examples.length} example{plugin.examples.length === 1 ? "" : "s"} &rarr;
        </span>
      </div>
    </div>
  );
}
