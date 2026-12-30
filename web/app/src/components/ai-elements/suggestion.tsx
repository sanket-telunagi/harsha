import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

export interface SuggestionsProps extends ComponentPropsWithoutRef<"div"> {}

export function Suggestions({ children, className, ...props }: SuggestionsProps) {
  return (
    <div className={cn("grid grid-cols-1 sm:grid-cols-2 gap-8 w-full", className)} {...props}>
      {children}
    </div>
  );
}

export interface SuggestionProps extends ComponentPropsWithoutRef<"button"> {
  suggestion: string;
  description?: string;
  icon?: React.ReactNode;
  onSelectPrompt?: (prompt: string) => void;
}

export function Suggestion({
  suggestion,
  description,
  icon,
  onSelectPrompt,
  className,
  onClick,
  ...props
}: SuggestionProps) {
  return (
    <button
      type="button"
      className={cn(
        "group flex w-full items-start gap-10 rounded-xl border border-line/70 bg-field p-12 text-left transition-[color,background-color,border-color,opacity,transform] hover:border-line hover:bg-subtle/80 hover: active:scale-[0.99] cursor-pointer",
        className,
      )}
      onClick={(e) => {
        onClick?.(e);
        onSelectPrompt?.(suggestion);
      }}
      {...props}
    >
      {icon && (
        <span className="mt-2 shrink-0 text-secondary group-hover:text-primary transition-colors">
          {icon}
        </span>
      )}
      <div className="flex-1 min-w-0 space-y-4">
        <span className="block text-xs font-medium text-primary leading-snug break-words">
          {suggestion}
        </span>
        {description && (
          <span className="block text-[11px] text-secondary leading-relaxed line-clamp-2">
            {description}
          </span>
        )}
      </div>
    </button>
  );
}
