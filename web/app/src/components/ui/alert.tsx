import * as React from "react";
import { cn } from "@/lib/utils";

export type AlertVariant = "default" | "destructive" | "success" | "warning" | "info";

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: AlertVariant;
}

const alertVariants: Record<AlertVariant, string> = {
  default: "bg-subtle/50 text-primary border-line [&>svg]:text-primary",
  destructive:
    "border-line-error/40 bg-line-error/10 text-line-error dark:border-line-error/50 [&>svg]:text-line-error",
  success:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 [&>svg]:text-emerald-600",
  warning:
    "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-400 [&>svg]:text-amber-600",
  info: "border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-400 [&>svg]:text-sky-600",
};

export const Alert = React.forwardRef<HTMLDivElement, AlertProps>(
  ({ className, variant = "default", ...props }, ref) => (
    <div
      ref={ref}
      role="alert"
      className={cn(
        "relative w-full rounded-control border p-16 [&>svg~*]:pl-28 [&>svg+div]:translate-y-[-3px] [&>svg]:absolute [&>svg]:left-16 [&>svg]:top-16 [&>svg]:size-16",
        alertVariants[variant],
        className,
      )}
      {...props}
    />
  ),
);
Alert.displayName = "Alert";

export const AlertTitle = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h5
    ref={ref}
    className={cn("mb-4 text-label-strong font-semibold leading-none tracking-tight", className)}
    {...props}
  />
));
AlertTitle.displayName = "AlertTitle";

export const AlertDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("text-caption leading-relaxed [&_p]:leading-relaxed", className)}
    {...props}
  />
));
AlertDescription.displayName = "AlertDescription";
