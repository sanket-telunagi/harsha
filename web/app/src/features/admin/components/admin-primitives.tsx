import { Link } from "@tanstack/react-router";
import { AlertCircle, AlertTriangle, ArrowRight, CheckCircle2, Info } from "lucide-react";
import type { ReactNode } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

export function AdminCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "flex flex-col gap-12 rounded-lg border border-line bg-field p-16",
        className,
      )}
    >
      {children}
    </section>
  );
}

const CALLOUT_STYLES = {
  error: {
    wrap: "border-line-error/30 bg-line-error/8 text-line-error",
    Icon: AlertCircle,
  },
  warn: {
    wrap: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
    Icon: AlertTriangle,
  },
  success: {
    wrap: "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  info: {
    wrap: "border-line bg-subtle text-secondary",
    Icon: Info,
  },
} as const;

export function AdminCallout({
  variant = "info",
  title,
  children,
  action,
  className,
}: {
  variant?: keyof typeof CALLOUT_STYLES;
  title?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const { wrap, Icon } = CALLOUT_STYLES[variant];
  return (
    <div
      className={cn(
        "flex flex-col justify-between gap-10 rounded-lg border px-14 py-10 text-caption sm:flex-row sm:items-center",
        wrap,
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-8">
        <Icon className="mt-1 size-14 shrink-0" />
        <div className="min-w-0">
          {title && <span className="mr-6 font-semibold text-primary">{title}</span>}
          {children}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function AdminField({
  label,
  hint,
  error,
  htmlFor,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  htmlFor?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-6", className)}>
      <label htmlFor={htmlFor} className="text-label text-primary">
        {label}
      </label>
      {children}
      {hint && !error && <span className="text-[11px] text-secondary">{hint}</span>}
      {error && <span className="text-[11px] text-line-error">{error}</span>}
    </div>
  );
}

export function AdminStatCard({
  label,
  value,
  hint,
  to,
  warn = false,
}: {
  label: string;
  value: string | number;
  hint?: string;
  to?: string;
  warn?: boolean;
}) {
  const display = typeof value === "number" ? value.toLocaleString() : value;
  const content = (
    <>
      <div className="flex items-center justify-between gap-8">
        <span className="text-eyebrow uppercase tracking-[0.05em] text-secondary">{label}</span>
        {to && (
          <ArrowRight className="size-13 text-placeholder transition-transform group-hover:translate-x-2 group-hover:text-primary" />
        )}
      </div>
      <span
        className={cn(
          "text-heading font-semibold leading-tight tracking-[-0.02em] tabular-nums",
          warn ? "text-line-error" : "text-primary",
        )}
      >
        {display}
      </span>
      {hint && <span className="truncate text-caption text-secondary">{hint}</span>}
    </>
  );

  const baseClass =
    "group flex flex-col gap-6 rounded-lg border border-line bg-field p-16 transition-colors";

  if (to) {
    return (
      <Link
        to={to}
        className={cn(
          baseClass,
          "hover:border-line-strong hover:bg-subtle/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
        )}
      >
        {content}
      </Link>
    );
  }
  return <div className={baseClass}>{content}</div>;
}

export interface AdminSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

const EMPTY_SENTINEL = "__admin_select_empty__";

export function AdminSelect({
  value,
  onValueChange,
  options,
  placeholder = "Select…",
  disabled,
  ariaLabel,
  id,
  size = "md",
  className,
  triggerClassName,
  align = "start",
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: AdminSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  id?: string;
  size?: "sm" | "md";
  className?: string;
  triggerClassName?: string;
  align?: "start" | "center" | "end";
}) {
  const hasEmptyOption = options.some((o) => o.value === "");
  const normalizedValue = value === "" ? (hasEmptyOption ? EMPTY_SENTINEL : "") : value;
  const selectedLabel =
    options.find((o) => o.value === value)?.label ?? (value ? value : placeholder);

  return (
    <Select
      value={normalizedValue}
      onValueChange={(next) => onValueChange(next === EMPTY_SENTINEL ? "" : next)}
      disabled={disabled}
      className={cn("w-full", className)}
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        disabled={disabled}
        className={cn(
          size === "sm" ? "h-32 text-label" : "h-34 text-body",
          "w-full gap-6 px-10 py-0",
          triggerClassName,
        )}
      >
        <SelectValue placeholder={placeholder}>{selectedLabel}</SelectValue>
      </SelectTrigger>
      <SelectContent align={align}>
        {options.map((opt) => (
          <SelectItem
            key={opt.value === "" ? EMPTY_SENTINEL : opt.value}
            value={opt.value === "" ? EMPTY_SENTINEL : opt.value}
            disabled={opt.disabled}
          >
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
