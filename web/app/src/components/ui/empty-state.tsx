import type * as React from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  ...props
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-field px-24 py-40 text-center",
        className,
      )}
      {...props}
    >
      {icon && (
        <div className="mb-12 flex size-36 items-center justify-center rounded-md border border-line bg-subtle text-secondary [&_svg]:size-16">
          {icon}
        </div>
      )}
      <h3 className="text-label-strong text-primary">{title}</h3>
      {description && (
        <p className="mt-4 max-w-[420px] text-body-small text-secondary">{description}</p>
      )}
      {action && <div className="mt-16 flex items-center gap-8">{action}</div>}
    </div>
  );
}
