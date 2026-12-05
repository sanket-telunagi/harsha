import React from "react";

export type WidgetViewDensity = "small" | "large" | "expanded";

export interface WidgetDensityToggleProps {
  density: WidgetViewDensity;
  onChange: (density: WidgetViewDensity) => void;
  className?: string;
}

export function WidgetDensityToggle({
  density,
  onChange,
  className = "",
}: WidgetDensityToggleProps) {
  return (
    <div
      data-testid="widget-density-toggle"
      className={`inline-flex items-center rounded-lg border border-border/60 bg-muted/30 p-1.5 text-[10px] font-mono select-none ${className}`}
    >
      <button
        type="button"
        title="Small Glance View"
        onClick={() => onChange("small")}
        data-testid="toggle-density-small"
        className={`px-6 py-1 rounded transition cursor-pointer ${
          density === "small"
            ? "bg-background text-foreground shadow-2xs font-bold border border-border/50"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        Small
      </button>
      <button
        type="button"
        title="Large Card View"
        onClick={() => onChange("large")}
        data-testid="toggle-density-large"
        className={`px-6 py-1 rounded transition cursor-pointer ${
          density === "large"
            ? "bg-background text-foreground shadow-2xs font-bold border border-border/50"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        Large
      </button>
      <button
        type="button"
        title="Expanded Studio View"
        onClick={() => onChange("expanded")}
        data-testid="toggle-density-expanded"
        className={`px-6 py-1 rounded transition cursor-pointer ${
          density === "expanded"
            ? "bg-background text-foreground shadow-2xs font-bold border border-border/50"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        Expanded
      </button>
    </div>
  );
}

export default WidgetDensityToggle;
