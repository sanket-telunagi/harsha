import type { ComponentPropsWithoutRef } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

export interface ModelOption {
  id: string;
  label: string;
  isLowestCost?: boolean;
}

export interface ModelSelectorProps extends ComponentPropsWithoutRef<"div"> {
  provider: string | null;
  providers: { id: string; label: string }[];
  onProviderChange: (providerId: string) => void;
  selectedModel: string;
  autoModelName?: string | null;
  models: ModelOption[];
  isLoading?: boolean;
  onModelChange: (modelId: string) => void;
}

export function isLowestCostModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    lower.includes("mini") ||
    lower.includes("haiku") ||
    lower.includes("small") ||
    lower.includes("nano") ||
    lower.includes("3.5") ||
    lower.includes("flash")
  );
}

export function ModelSelector({
  provider,
  providers,
  onProviderChange,
  selectedModel,
  autoModelName,
  models,
  isLoading = false,
  onModelChange,
  className,
  ...props
}: ModelSelectorProps) {
  const isAuto = selectedModel === "auto" || !selectedModel;
  const currentModelIsLowestCost = isAuto || isLowestCostModel(selectedModel);

  return (
    <div className={cn("flex items-center gap-4 text-xs min-w-0", className)} {...props}>
      {providers.length > 0 ? (
        <>
          <Select value={provider ?? undefined} onValueChange={onProviderChange}>
            <SelectTrigger className="h-26 w-auto max-w-[120px] rounded-lg border border-line/60 bg-subtle/60 px-8 py-0 text-xs font-medium text-secondary hover:text-primary hover:bg-subtle shadow-2xs focus:ring-0 transition-colors">
              <SelectValue placeholder="Provider" />
            </SelectTrigger>
            <SelectContent side="top" className="w-[180px]">
              {providers.map((p) => (
                <SelectItem key={p.id} value={p.id} className="text-xs">
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {provider && (
            <Select value={selectedModel} onValueChange={onModelChange}>
              <SelectTrigger className="h-26 w-auto max-w-[180px] rounded-lg border border-line/60 bg-subtle/60 px-8 py-0 text-xs font-medium text-secondary hover:text-primary hover:bg-subtle shadow-2xs focus:ring-0 transition-colors">
                <div className="flex items-center gap-4 truncate">
                  <SelectValue placeholder="Model" />
                  {currentModelIsLowestCost && (
                    <Badge
                      variant="good"
                      className="px-4 py-0 text-[10px] font-mono uppercase tracking-wider"
                    >
                      Lowest cost
                    </Badge>
                  )}
                </div>
              </SelectTrigger>
              <SelectContent side="top" className="w-[280px]">
                <SelectItem value="auto" className="py-8">
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-6">
                      <span className="font-semibold text-primary text-xs">Auto (Lowest Cost)</span>
                      <Badge variant="good" className="px-4 py-0 text-[10px]">
                        Default
                      </Badge>
                    </div>
                    <span className="text-[11px] text-secondary">
                      {autoModelName
                        ? `Resolves to ${autoModelName}`
                        : "Picks cheapest capable model"}
                    </span>
                  </div>
                </SelectItem>

                {isLoading && <p className="px-8 py-4 text-xs text-secondary">Loading catalog…</p>}

                {models.map((m) => {
                  const cheap = isLowestCostModel(m.id);
                  return (
                    <SelectItem key={m.id} value={m.id} className="py-8">
                      <div className="flex items-center justify-between w-full gap-6">
                        <span className="truncate text-xs">{m.label}</span>
                        {cheap && (
                          <Badge variant="good" className="px-4 py-0 text-[10px] shrink-0">
                            Low cost
                          </Badge>
                        )}
                      </div>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          )}
        </>
      ) : (
        <span className="text-xs text-secondary">No AI model configured</span>
      )}
    </div>
  );
}
