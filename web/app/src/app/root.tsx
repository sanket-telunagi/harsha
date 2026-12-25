import {
  createRootRoute,
  Link,
  type NavigateOptions,
  Outlet,
  type ToOptions,
  useRouter,
} from "@tanstack/react-router";
import { ArrowLeft, Compass, Home } from "lucide-react";
import { RouterProvider } from "react-aria-components";
import { AuthLayout, PageIntro, PrimaryLink } from "ui";
import { ApiError } from "@/api/client";
import { ErrorBoundary } from "@/components/error-boundary";
import { Toaster as SonnerToaster } from "@/components/ui/sonner";

declare module "react-aria-components" {
  interface RouterConfig {
    href: ToOptions["to"];
    routerOptions: Omit<NavigateOptions, keyof ToOptions>;
  }
}

function Root() {
  const router = useRouter();
  return (
    <RouterProvider
      navigate={(to, options) => router.navigate({ ...options, to })}
      useHref={(to) => router.buildLocation({ to }).href}
    >
      <ErrorBoundary isPage fallbackTitle="Application Error">
        <Outlet />
      </ErrorBoundary>
      <SonnerToaster />
    </RouterProvider>
  );
}

function NotFound() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-[24px] bg-white p-[24px] font-[family-name:var(--font-geist)] text-[#0a0a0a] antialiased md:p-[40px] dark:bg-[#09090b] dark:text-[#fafafa]">
      <div className="w-full max-w-[384px]">
        <div className="flex flex-col items-center gap-[24px] text-center">
          <div
            aria-hidden="true"
            className="flex items-center justify-center gap-[6px] select-none"
          >
            <span className="text-[76px] leading-none font-bold tracking-[-0.06em] text-[#0a0a0a] tabular-nums dark:text-[#fafafa]">
              4
            </span>
            <div className="flex size-[64px] items-center justify-center rounded-[16px] border border-[#e5e5e5] bg-[#f5f5f5]/80 text-[#0a0a0a] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:border-white/15 dark:bg-white/[0.06] dark:text-[#fafafa]">
              <Compass className="size-[32px]" strokeWidth={1.6} />
            </div>
            <span className="text-[76px] leading-none font-bold tracking-[-0.06em] text-[#0a0a0a] tabular-nums dark:text-[#fafafa]">
              4
            </span>
          </div>

          <div className="flex flex-col items-center gap-[8px]">
            <h1 className="text-[20px] leading-[28px] font-bold tracking-[-0.015em] text-[#0a0a0a] dark:text-[#fafafa]">
              This page does not exist
            </h1>
            <p className="text-[13px] leading-[19px] font-normal text-[#737373] dark:text-[#a3a3a3]">
              The address may be mistyped, or the page may have moved.
            </p>
          </div>

          <div className="flex w-full flex-col gap-[10px]">
            <Link
              to="/"
              className="inline-flex h-[36px] w-full shrink-0 items-center justify-center gap-[8px] rounded-[6px] bg-[#171717] px-[16px] text-[14px] font-medium whitespace-nowrap text-[#fafafa] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] transition-colors outline-none hover:bg-[#171717]/90 focus-visible:ring-[3px] focus-visible:ring-[#a3a3a3]/50 dark:bg-[#e5e5e5] dark:text-[#171717] dark:hover:bg-[#e5e5e5]/90 dark:focus-visible:ring-[#737373]/50"
            >
              <Home className="size-[15px]" aria-hidden="true" />
              <span>Return to Home</span>
            </Link>
            <Link
              to="/sign-in"
              className="inline-flex h-[36px] w-full shrink-0 items-center justify-center gap-[8px] rounded-[6px] border border-[#e5e5e5] bg-transparent px-[16px] text-[14px] font-medium whitespace-nowrap text-[#0a0a0a] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] transition-colors outline-none hover:bg-[#f5f5f5] focus-visible:border-[#a3a3a3] focus-visible:ring-[3px] focus-visible:ring-[#a3a3a3]/50 dark:border-white/15 dark:bg-white/[0.045] dark:text-[#fafafa] dark:hover:bg-white/[0.09] dark:focus-visible:border-[#737373] dark:focus-visible:ring-[#737373]/50"
            >
              <ArrowLeft className="size-[15px]" aria-hidden="true" />
              <span>Return to sign in</span>
            </Link>
          </div>

          <p className="flex items-center justify-center gap-[10px] px-[24px] text-center text-[13px] leading-[20px] text-[#737373] dark:text-[#a3a3a3]">
            <span className="font-medium text-[#0a0a0a] dark:text-[#fafafa]">harsha</span>
            <span aria-hidden="true" className="text-[#d4d4d4] dark:text-white/25">
              |
            </span>
            <span>Team workspace</span>
          </p>
        </div>
      </div>
    </div>
  );
}

function RootError({ error, reset }: { error: unknown; reset?: () => void }) {
  const router = useRouter();
  const errorMessage =
    error instanceof Error && error.message
      ? error.message
      : "An unexpected application error occurred.";

  const isApiErr = error instanceof ApiError;

  return (
    <AuthLayout>
      <PageIntro
        eyebrow={isApiErr ? `Error ${error.status} · ${error.code}` : "Application Error"}
        title="Something went wrong"
        description={errorMessage}
      />
      {isApiErr && error.fields && Object.keys(error.fields).length > 0 && (
        <div className="mt-12 rounded-lg border border-line bg-field p-12 text-13 text-secondary font-mono">
          {JSON.stringify(error.fields, null, 2)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-12 mt-16">
        <button
          type="button"
          onClick={() => {
            if (reset) reset();
            else void router.invalidate();
          }}
          className="inline-flex h-36 items-center justify-center rounded-button bg-primary px-16 text-label-strong text-on-primary transition hover:opacity-90 active:scale-[0.98] cursor-pointer"
        >
          Try again
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex h-36 items-center justify-center rounded-button border border-line bg-field px-16 text-label-strong text-primary transition hover:bg-canvas active:scale-[0.98] cursor-pointer"
        >
          Reload page
        </button>
        <PrimaryLink href="/">Return to Home</PrimaryLink>
      </div>
    </AuthLayout>
  );
}

export const rootRoute = createRootRoute({
  component: Root,
  notFoundComponent: NotFound,
  errorComponent: RootError,
});
