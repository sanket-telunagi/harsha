import {
  createRootRoute,
  type NavigateOptions,
  Outlet,
  type ToOptions,
  useRouter,
} from "@tanstack/react-router";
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
    <AuthLayout>
      <PageIntro
        eyebrow="Not found"
        title="This page does not exist"
        description="The address may be mistyped, or the page may have moved."
      />
      <div className="flex flex-wrap items-center gap-12 mt-16">
        <PrimaryLink href="/">Return to Home</PrimaryLink>
        <PrimaryLink href="/sign-in">Return to sign in</PrimaryLink>
      </div>
    </AuthLayout>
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
