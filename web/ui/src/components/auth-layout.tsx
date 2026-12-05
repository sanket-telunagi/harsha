import type { ReactNode } from "react";
import { Form, type FormProps } from "react-aria-components";

export interface AuthLayoutProps {
  children: ReactNode;
  steps?: ReactNode;
  footer?: string;
}

export function AuthLayout({ children, steps, footer = "Team workspace" }: AuthLayoutProps) {
  return (
    <div className="relative flex min-h-dvh flex-col bg-canvas px-(--layout-page-x) pt-28 pb-22 overflow-hidden">
      {/* Subtle ambient pastel gradients for light mode depth */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-120 -left-120 size-480 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(222,212,244,0.45),transparent_70%)] blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/4 -right-120 size-520 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(207,229,214,0.4),transparent_70%)] blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-100 left-1/3 size-500 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(196,236,243,0.35),transparent_70%)] blur-3xl"
      />

      <header className="relative z-10 flex h-40 items-center justify-between">
        <Wordmark />
      </header>
      <main className="relative z-10 flex flex-1 flex-col items-center gap-32 pt-(--layout-content-top) pb-48">
        {steps}
        <div className="glass-card flex w-full max-w-440 flex-col gap-18 rounded-2xl p-32 shadow-sm border border-line/80">
          {children}
        </div>
      </main>
      <footer className="relative z-10 flex h-24 items-center gap-8 text-footer text-secondary">
        <span className="font-medium text-primary">harsha</span>
        <span aria-hidden className="text-line">
          |
        </span>
        <span>{footer}</span>
      </footer>
    </div>
  );
}

export function Wordmark() {
  return <span className="text-brand text-primary">harsha</span>;
}

export interface PageIntroProps {
  eyebrow?: string | readonly string[];
  title: string;
  description?: ReactNode;
  /** Tighter header for in-app (shell) pages */
  compact?: boolean;
  align?: "start" | "center";
}

export function PageIntro({ eyebrow, title, description, compact, align }: PageIntroProps) {
  const context = eyebrow
    ? typeof eyebrow === "string"
      ? eyebrow
      : eyebrow.join(" / ")
    : undefined;
  if (compact) {
    return (
      <header className="flex flex-col gap-4 border-b border-line pb-12">
        <title>{`${title} · harsha`}</title>
        <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
          <h1
            className={`text-label-strong text-primary ${align === "center" ? "text-center" : ""}`.trim()}
          >
            {title}
          </h1>
          {context && <span className="text-caption text-secondary">{context}</span>}
        </div>
        {description && <p className="text-caption text-secondary">{description}</p>}
      </header>
    );
  }
  return (
    <div className="flex flex-col gap-15">
      <title>{`${title} · harsha`}</title>
      {context && (
        <p
          className={`text-eyebrow text-secondary uppercase ${align === "center" ? "text-center" : ""}`.trim()}
        >
          {context}
        </p>
      )}
      <h1 className={`text-heading text-primary ${align === "center" ? "text-center" : ""}`.trim()}>
        {title}
      </h1>
      {description && <p className="text-body text-secondary">{description}</p>}
    </div>
  );
}

export type AuthFormProps = Omit<FormProps, "className" | "style">;

export function AuthForm({ children, ...props }: AuthFormProps) {
  return (
    <Form {...props} className="flex flex-col gap-15">
      {children}
    </Form>
  );
}
