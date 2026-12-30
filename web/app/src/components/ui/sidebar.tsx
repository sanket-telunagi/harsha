import { ChevronsUpDown } from "lucide-react";
import {
  type ButtonHTMLAttributes,
  createContext,
  type HTMLAttributes,
  type ReactNode,
  useContext,
} from "react";
import { cn } from "@/lib/utils";

interface SidebarContextValue {
  isExpanded: boolean;
}

const SidebarContext = createContext<SidebarContextValue>({ isExpanded: true });
export const useSidebar = () => useContext(SidebarContext);
export const SidebarProvider = SidebarContext.Provider;

export function SidebarContent({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overflow-x-hidden no-scrollbar",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarGroup({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex w-full flex-col gap-4", className)} {...props} />;
}

export function SidebarGroupLabel({
  className = "",
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  const { isExpanded } = useSidebar();
  return (
    <p
      className={cn(
        "px-6 text-eyebrow font-semibold uppercase tracking-[0.06em] text-secondary transition-[opacity,max-height,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] select-none whitespace-nowrap",
        isExpanded
          ? "opacity-100 max-h-20 mb-4 translate-x-0"
          : "opacity-0 max-h-0 -translate-x-2 overflow-hidden my-0 py-0 pointer-events-none",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarMenu({ className = "", ...props }: HTMLAttributes<HTMLUListElement>) {
  return <ul className={cn("flex w-full flex-col gap-2 p-0 m-0", className)} {...props} />;
}

export function SidebarMenuItem({ className = "", ...props }: HTMLAttributes<HTMLLIElement>) {
  return <li className={cn("list-none w-full", className)} {...props} />;
}

export interface SidebarMenuButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  isActive?: boolean;
  icon?: ReactNode;
  badge?: ReactNode;
  sub?: boolean;
  tooltip?: string;
}

export function SidebarMenuButton({
  isActive = false,
  icon,
  badge,
  sub = false,
  tooltip,
  className = "",
  children,
  type = "button",
  ...props
}: SidebarMenuButtonProps) {
  const { isExpanded } = useSidebar();
  const labelText = typeof children === "string" ? children : undefined;
  const computedTitle = tooltip || labelText;

  return (
    <button
      type={type}
      title={computedTitle}
      aria-label={computedTitle}
      className={cn(
        "group/btn relative flex w-full h-32 items-center rounded-md outline-none transition-colors duration-150",
        isExpanded ? "px-10 justify-start" : "justify-center px-0",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
        isActive
          ? "border border-line bg-subtle font-medium text-primary"
          : "border border-transparent text-secondary hover:bg-subtle/70 hover:text-primary",
        className,
      )}
      {...props}
    >
      {/* Icon: exactly centered when collapsed */}
      {icon && (
        <span
          className={cn(
            "flex size-16 shrink-0 items-center justify-center transition-colors duration-150",
            isActive ? "text-primary" : "text-secondary group-hover/btn:text-primary",
          )}
        >
          {icon}
        </span>
      )}

      {/* Label: smoothly transitions on both entry and exit */}
      <span
        className={cn(
          "min-w-0 text-label text-left whitespace-nowrap overflow-hidden transition-[opacity,transform,max-width] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
          isExpanded
            ? "flex-1 pl-10 opacity-100 max-w-160 translate-x-0"
            : "w-0 max-w-0 opacity-0 -translate-x-2 pl-0 pointer-events-none",
        )}
      >
        {children}
      </span>

      {/* Badge: dot indicator when collapsed, full chip when expanded */}
      {badge !== undefined && badge !== null && (
        <span
          className={cn(
            "overflow-hidden transition-[opacity,max-width] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
            isExpanded
              ? "shrink-0 rounded-full bg-subtle border border-line px-6 py-0.5 text-[11px] leading-[14px] font-medium text-primary tabular-nums ml-auto opacity-100 max-w-40"
              : "absolute top-5 right-5 flex size-6 rounded-full bg-primary ring-2 ring-canvas p-0 border-0",
          )}
        >
          {isExpanded ? badge : null}
        </span>
      )}
    </button>
  );
}

export function SidebarSeparator({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div role="separator" className={cn("my-6 h-px bg-line/80 w-full", className)} {...props} />
  );
}

export function SidebarFooter({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("mt-auto flex w-full flex-col gap-6 border-t border-line/80 pt-8", className)}
      {...props}
    />
  );
}

export interface SidebarTeamSwitcherProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  teamName?: string | null;
  teamRole?: string | null;
}

export function SidebarTeamSwitcher({
  teamName,
  teamRole,
  className = "",
  type = "button",
  ...props
}: SidebarTeamSwitcherProps) {
  const { isExpanded } = useSidebar();
  const label = teamName?.trim() || "No team selected";
  const initial = teamName?.trim() ? teamName.trim().slice(0, 1).toUpperCase() : "?";

  const roleLabel =
    teamRole === "owner"
      ? "Owner · Change team"
      : teamRole === "member"
        ? "Member · Change team"
        : teamRole
          ? `${teamRole} · Choose or create a team`
          : "Choose or create a team";

  const title = `${label} (${roleLabel})`;

  return (
    <button
      type={type}
      title={title}
      aria-label={title}
      className={cn(
        "group flex w-full items-center rounded-md border border-line bg-field transition-[background-color,border-color] duration-150 outline-none",
        isExpanded
          ? "h-44 px-10 gap-10 hover:border-line-strong hover:bg-subtle justify-start"
          : "h-34 justify-center p-0 hover:bg-subtle hover:border-line-strong",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
        className,
      )}
      {...props}
    >
      {/* Initial: size-28 in collapsed 36px button, size-32 in expanded 48px button */}
      <span
        className={cn(
          "flex shrink-0 items-center justify-center rounded-md bg-subtle font-semibold text-primary transition-[width,height] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
          isExpanded ? "size-32 text-label-strong group-hover:scale-105" : "size-28 text-caption",
        )}
      >
        {initial}
      </span>

      {/* Team Info: smoothly animates width and opacity on both open and close */}
      <div
        className={cn(
          "text-left whitespace-nowrap overflow-hidden flex flex-col justify-center transition-[opacity,max-width,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
          isExpanded
            ? "min-w-0 flex-1 opacity-100 max-w-160 translate-x-0"
            : "w-0 max-w-0 opacity-0 -translate-x-2 pointer-events-none",
        )}
      >
        <span className="block truncate text-label-strong text-primary leading-tight">{label}</span>
        <span className="block truncate text-caption text-secondary leading-tight mt-2">
          {roleLabel}
        </span>
      </div>

      <ChevronsUpDown
        className={cn(
          "size-14 shrink-0 text-secondary transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
          isExpanded
            ? "opacity-60 scale-100 ml-auto group-hover:opacity-100"
            : "opacity-0 scale-75 w-0 pointer-events-none",
        )}
      />
    </button>
  );
}
