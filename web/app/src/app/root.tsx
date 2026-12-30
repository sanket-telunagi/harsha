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
    <div className="flex min-h-svh flex-col items-center justify-center gap-24 bg-canvas p-24 font-sans text-primary antialiased md:p-40">
      <div className="w-full max-w-[384px]">
        <div className="flex flex-col items-center gap-24 text-center">
          <div
            aria-hidden="true"
            className="flex items-center justify-center gap-6 select-none"
          >
            <span className="text-[76px] leading-none font-semibold tracking-[-0.06em] text-primary tabular-nums">
              4
            </span>
            <div className="flex size-64 items-center justify-center rounded-xl border border-line bg-field text-primary">
              <Compass className="size-32" strokeWidth={1.6} />
            </div>
            <span className="text-[76px] leading-none font-semibold tracking-[-0.06em] text-primary tabular-nums">
              4
            </span>
          </div>

          <div className="flex flex-col items-center gap-8">
            <h1 className="text-xl font-semibold tracking-[-0.02em] text-primary">
              This page does not exist
            </h1>
            <p className="text-body-small text-secondary">
              The address may be mistyped, or the page may have moved.
            </p>
          </div>

          <div className="flex w-full flex-col gap-10">
            <Link
              to="/"
              className="inline-flex h-36 w-full shrink-0 items-center justify-center gap-8 rounded-md bg-action px-16 text-button whitespace-nowrap text-on-action transition-colors outline-none hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus"
            >
              <Home className="size-15" aria-hidden="true" />
              <span>Return to Home</span>
            </Link>
            <Link
              to="/sign-in"
              className="inline-flex h-36 w-full shrink-0 items-center justify-center gap-8 rounded-md border border-line bg-field px-16 text-button whitespace-nowrap text-primary transition-colors outline-none hover:bg-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus"
            >
              <ArrowLeft className="size-15" aria-hidden="true" />
              <span>Return to sign in</span>
            </Link>
          </div>

          <p className="flex items-center justify-center gap-10 px-24 text-center text-body-small text-secondary">
            <span className="font-medium text-primary">harsha</span>
            <span aria-hidden="true" className="text-line">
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
        <div className="mt-12 rounded-lg border border-line bg-field p-12 text-body-small text-secondary font-mono">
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
          className="inline-flex h-36 items-center justify-center rounded-md bg-action px-16 text-button text-on-action transition-colors hover:bg-action-hover active:scale-[0.98] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus"
        >
          Try again
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex h-36 items-center justify-center rounded-md border border-line bg-field px-16 text-button text-primary transition-colors hover:bg-subtle active:scale-[0.98] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus"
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
