import type { ReactNode } from "react";
import { Button, type ButtonProps, Link, type LinkProps } from "react-aria-components";

const primaryAction = [
  "btn-gloss-primary inline-flex h-48 w-full cursor-pointer items-center justify-center rounded-xl px-16",
  "text-button text-on-action outline-none motion-safe:transition-all",
  "data-hovered:opacity-95 data-pressed:opacity-90",
  "data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-focus-visible:outline-line-focus",
  "data-disabled:cursor-not-allowed data-disabled:bg-action-disabled data-disabled:text-on-action-disabled",
  "data-pending:cursor-wait data-pending:bg-action-disabled data-pending:text-on-action-disabled",
].join(" ");

export interface PrimaryActionProps extends Omit<ButtonProps, "className" | "style" | "children"> {
  children: ReactNode;
}

export function PrimaryAction({ type = "submit", children, ...props }: PrimaryActionProps) {
  return (
    <Button {...props} type={type} className={primaryAction}>
      {children}
    </Button>
  );
}

export interface PrimaryLinkProps extends Omit<LinkProps, "className" | "style" | "children"> {
  children: ReactNode;
}

export function PrimaryLink({ children, ...props }: PrimaryLinkProps) {
  return (
    <Link {...props} className={primaryAction}>
      {children}
    </Link>
  );
}
