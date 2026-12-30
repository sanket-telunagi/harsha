import type * as React from "react";
import { cn } from "@/lib/utils";

export function Kbd({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        "inline-flex h-18 min-w-18 shrink-0 items-center justify-center rounded-[4px] border border-line bg-subtle px-4 font-mono text-[11px] leading-none font-medium text-secondary select-none",
        className,
      )}
      {...props}
    />
  );
}
