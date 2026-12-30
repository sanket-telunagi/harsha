import type * as React from "react";
import { cn } from "@/lib/utils";

export interface PageHeaderProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  badge?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}

export function PageHeader({
  eyebrow,
  title,
  badge,
  description,
  actions,
  className,
  ...props
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex flex-col gap-12 border-b border-line pb-16 sm:flex-row sm:items-end sm:justify-between",
        className,
      )}
      {...props}
    >
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-4 text-eyebrow uppercase tracking-[0.06em] text-secondary">{eyebrow}</p>
        )}
        <div className="flex flex-wrap items-center gap-8">
          <h1 className="text-heading text-primary tracking-[-0.02em]">{title}</h1>
          {badge}
        </div>
        {description && <p className="mt-4 text-body-small text-secondary">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-8">{actions}</div>}
    </header>
  );
}
