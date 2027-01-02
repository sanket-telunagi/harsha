import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Menu, Shield, X } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { AppLayout } from "@/shell/app-layout";
import { ADMIN_NAV_GROUPS, findAdminNavItem } from "./nav";

function AdminSidebarNav({
  pathname,
  onNavigate,
}: {
  pathname: string;
  onNavigate?: () => void;
}) {
  const navigate = useNavigate();

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-56 shrink-0 items-center gap-10 border-b border-line px-16">
        <div className="flex size-28 shrink-0 items-center justify-center rounded-md border border-line bg-subtle text-primary">
          <Shield className="size-14" strokeWidth={1.75} />
        </div>
        <div className="flex min-w-0 flex-col gap-1 leading-none">
          <span className="truncate text-label-strong text-primary">Admin Console</span>
          <span className="truncate text-[11px] text-secondary">Platform control plane</span>
        </div>
      </div>

      <nav
        aria-label="Admin navigation"
        className="flex-1 overflow-y-auto px-10 py-12 flex flex-col gap-16"
      >
        {ADMIN_NAV_GROUPS.map((group) => (
          <div key={group.id} className="flex flex-col gap-4">
            <span className="px-8 text-eyebrow uppercase tracking-[0.05em] text-placeholder">
              {group.label}
            </span>
            <div className="flex flex-col gap-2">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = item.exact
                  ? pathname === item.path
                  : pathname === item.path || pathname.startsWith(`${item.path}/`);
                return (
                  <Link
                    key={item.id}
                    to={item.path}
                    onClick={onNavigate}
                    className={cn(
                      "flex h-30 items-center gap-8 rounded-md px-8 text-label transition-[color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
                      active
                        ? "bg-subtle text-primary font-medium"
                        : "text-secondary hover:bg-subtle/60 hover:text-primary",
                    )}
                  >
                    <Icon className="size-15 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-line px-10 py-10">
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start"
          onClick={() => {
            onNavigate?.();
            void navigate({ to: "/workspace" });
          }}
        >
          <ArrowLeft className="size-14" />
          Back to workspace
        </Button>
      </div>
    </div>
  );
}

export function AdminLayout() {
  const { pathname } = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const current = findAdminNavItem(pathname);

  return (
    <AppLayout flush>
      <div className="flex h-full min-h-0 w-full bg-canvas">
        {/* Desktop secondary sidebar */}
        <aside className="hidden w-[200px] shrink-0 border-r border-line bg-field md:flex md:flex-col lg:w-[228px]">
          <AdminSidebarNav pathname={pathname} />
        </aside>

        {/* Mobile navigation sheet */}
        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetContent side="left" className="w-[240px] max-w-[85vw] bg-field p-0">
            <SheetHeader className="sr-only">
              <SheetTitle>Admin Console Navigation</SheetTitle>
            </SheetHeader>
            <AdminSidebarNav pathname={pathname} onNavigate={() => setMobileNavOpen(false)} />
          </SheetContent>
        </Sheet>

        {/* Main admin content */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <header className="flex h-56 shrink-0 items-center justify-between gap-12 border-b border-line bg-field px-16 md:px-24">
            <div className="flex min-w-0 items-center gap-10">
              <Button
                variant="ghost"
                size="icon"
                className="md:hidden"
                aria-label="Open admin menu"
                onClick={() => setMobileNavOpen((v) => !v)}
              >
                {mobileNavOpen ? <X className="size-16" /> : <Menu className="size-16" />}
              </Button>
              <div className="flex min-w-0 flex-col gap-2 leading-none">
                <h1 className="truncate text-lg font-semibold leading-tight tracking-[-0.015em] text-primary">
                  {current?.label ?? "Admin Console"}
                </h1>
                {current?.description && (
                  <p className="hidden truncate text-caption text-secondary sm:block">
                    {current.description}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-8">
              <Badge variant="secondary" className="hidden sm:inline-flex">
                Human session only
              </Badge>
            </div>
          </header>

          <main className="flex-1 overflow-y-auto px-12 py-16 sm:px-16 md:px-24 md:py-20">
            <div className="flex w-full min-w-0 flex-col gap-16">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </AppLayout>
  );
}
