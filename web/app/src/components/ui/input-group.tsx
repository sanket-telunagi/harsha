import * as React from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface InputGroupProps extends React.HTMLAttributes<HTMLDivElement> {}

export function InputGroup({ className, ...props }: InputGroupProps) {
  return (
    <div
      className={cn(
        "relative flex flex-col rounded-2xl border border-border/80 bg-card shadow-xs transition-colors focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/40 overflow-hidden",
        className,
      )}
      {...props}
    />
  );
}

export interface InputGroupTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const InputGroupTextarea = React.forwardRef<HTMLTextAreaElement, InputGroupTextareaProps>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        className={cn(
          "w-full resize-none bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none focus:outline-none min-h-[64px] p-12 leading-relaxed",
          className,
        )}
        {...props}
      />
    );
  },
);
InputGroupTextarea.displayName = "InputGroupTextarea";

export interface InputGroupAddonProps extends React.HTMLAttributes<HTMLDivElement> {
  align?: "block-start" | "block-end" | "inline-start" | "inline-end";
}

export function InputGroupAddon({
  className,
  align = "block-end",
  ...props
}: InputGroupAddonProps) {
  return (
    <div
      className={cn(
        "flex items-center gap-6 px-10 py-8 bg-muted/20 border-t border-border/40",
        align === "block-start" && "border-t-0 border-b",
        className,
      )}
      {...props}
    />
  );
}

export interface InputGroupButtonProps extends ButtonProps {}

export const InputGroupButton = React.forwardRef<HTMLButtonElement, InputGroupButtonProps>(
  ({ className, variant = "outline", size = "sm", ...props }, ref) => {
    return (
      <Button
        ref={ref}
        variant={variant}
        size={size}
        className={cn("gap-4 text-xs font-medium shrink-0", className)}
        {...props}
      />
    );
  },
);
InputGroupButton.displayName = "InputGroupButton";
