import type * as React from "react";
import { cn } from "@/lib/utils";

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {}

export function Skeleton({ className, ...props }: SkeletonProps) {
  return <div className={cn("animate-pulse rounded-md bg-subtle", className)} {...props} />;
}

export function TableSkeleton({
  rows = 6,
  cols = 5,
  className,
}: {
  rows?: number;
  cols?: number;
  className?: string;
}) {
  return (
    <div
      className={cn("w-full overflow-hidden rounded-lg border border-line bg-field", className)}
      aria-busy="true"
      aria-label="Loading table"
    >
      <div className="flex items-center gap-12 border-b border-line bg-subtle/50 px-12 py-10">
        {Array.from({ length: cols }).map((_, i) => (
          <Skeleton key={i} className={cn("h-12", i === 0 ? "w-1/4" : "flex-1")} />
        ))}
      </div>
      <div className="divide-y divide-line">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-12 px-12 py-10">
            {Array.from({ length: cols }).map((_, c) => (
              <Skeleton
                key={c}
                className={cn(
                  "h-12",
                  c === 0 ? "w-1/4" : c === cols - 1 ? "w-64 shrink-0" : "flex-1",
                )}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardGridSkeleton({
  count = 6,
  className,
}: {
  count?: number;
  className?: string;
}) {
  return (
    <div
      className={cn("grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-3", className)}
      aria-busy="true"
      aria-label="Loading cards"
    >
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="flex flex-col gap-10 rounded-lg border border-line bg-field p-16"
        >
          <div className="flex items-center gap-10">
            <Skeleton className="size-32 rounded-md shrink-0" />
            <div className="flex flex-1 flex-col gap-6">
              <Skeleton className="h-12 w-2/3" />
              <Skeleton className="h-10 w-1/2" />
            </div>
          </div>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-4/5" />
        </div>
      ))}
    </div>
  );
}

export function SplitWorkbenchSkeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn("flex h-full min-h-[360px] w-full overflow-hidden bg-canvas", className)}
      aria-busy="true"
      aria-label="Loading workbench"
    >
      <div className="hidden w-[240px] shrink-0 flex-col gap-8 border-r border-line bg-field p-12 md:flex">
        <Skeleton className="h-28 w-full rounded-md" />
        <Skeleton className="mt-6 h-12 w-3/4" />
        <Skeleton className="h-12 w-5/6" />
        <Skeleton className="h-12 w-2/3" />
        <Skeleton className="h-12 w-4/5" />
        <Skeleton className="h-12 w-1/2" />
      </div>
      <div className="flex flex-1 flex-col gap-12 p-16">
        <div className="flex items-center gap-8">
          <Skeleton className="h-32 w-80 rounded-md" />
          <Skeleton className="h-32 flex-1 rounded-md" />
          <Skeleton className="h-32 w-72 rounded-md" />
        </div>
        <Skeleton className="h-24 w-1/3" />
        <Skeleton className="flex-1 w-full rounded-lg" />
      </div>
    </div>
  );
}
