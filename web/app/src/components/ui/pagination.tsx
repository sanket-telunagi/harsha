import { ChevronLeft, ChevronRight, MoreHorizontal } from "lucide-react";
import * as React from "react";
import type { ButtonSize } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function Pagination({ className, ...props }: React.ComponentProps<"nav">) {
  return (
    <nav
      role="navigation"
      aria-label="pagination"
      data-slot="pagination"
      className={cn("flex items-center justify-center", className)}
      {...props}
    />
  );
}

function PaginationContent({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="pagination-content"
      className={cn("flex flex-row items-center gap-4", className)}
      {...props}
    />
  );
}

function PaginationItem({ ...props }: React.ComponentProps<"li">) {
  return <li data-slot="pagination-item" {...props} />;
}

const linkSizes: Record<ButtonSize, string> = {
  xs: "h-24 gap-4 px-8 text-caption rounded-lg",
  sm: "h-28 gap-6 px-10 text-label rounded-lg",
  md: "h-32 gap-6 px-12 text-label rounded-xl",
  lg: "h-38 gap-8 px-16 text-body rounded-xl",
  icon: "size-28 justify-center p-0 rounded-lg",
  "icon-sm": "size-24 justify-center p-0 rounded-md",
  "icon-xs": "size-20 justify-center p-0 rounded-md",
};

type PaginationLinkProps = {
  isActive?: boolean;
  disabled?: boolean;
  size?: ButtonSize;
} & React.ComponentProps<"a">;

function PaginationLink({
  className,
  isActive,
  disabled,
  size = "icon",
  onClick,
  ...props
}: PaginationLinkProps) {
  return (
    <a
      aria-current={isActive ? "page" : undefined}
      aria-disabled={disabled ? "true" : undefined}
      tabIndex={disabled ? -1 : props.tabIndex}
      data-slot="pagination-link"
      data-active={isActive}
      onClick={(event) => {
        if (disabled) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium transition-colors cursor-pointer",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-line-focus",
        "[&_svg]:shrink-0 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-14",
        isActive
          ? "border border-line bg-subtle/50 text-primary shadow-2xs hover:bg-subtle/80"
          : "border border-transparent text-primary/90 hover:bg-subtle/80 hover:text-primary",
        disabled && "pointer-events-none opacity-45",
        linkSizes[size],
        className,
      )}
      {...props}
    />
  );
}

function PaginationPrevious({
  className,
  iconOnly = false,
  ...props
}: React.ComponentProps<typeof PaginationLink> & { iconOnly?: boolean }) {
  return (
    <PaginationLink
      aria-label="Go to previous page"
      size={iconOnly ? "icon-sm" : "sm"}
      className={cn(iconOnly ? "px-0" : "gap-4 pl-8 pr-10", className)}
      {...props}
    >
      <ChevronLeft className="size-14" />
      {!iconOnly && <span className="hidden sm:block">Previous</span>}
    </PaginationLink>
  );
}

function PaginationNext({
  className,
  iconOnly = false,
  ...props
}: React.ComponentProps<typeof PaginationLink> & { iconOnly?: boolean }) {
  return (
    <PaginationLink
      aria-label="Go to next page"
      size={iconOnly ? "icon-sm" : "sm"}
      className={cn(iconOnly ? "px-0" : "gap-4 pl-10 pr-8", className)}
      {...props}
    >
      {!iconOnly && <span className="hidden sm:block">Next</span>}
      <ChevronRight className="size-14" />
    </PaginationLink>
  );
}

function PaginationEllipsis({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      aria-hidden
      data-slot="pagination-ellipsis"
      className={cn("flex size-24 items-center justify-center text-secondary", className)}
      {...props}
    >
      <MoreHorizontal className="size-14" />
      <span className="sr-only">More pages</span>
    </span>
  );
}

export {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
};
