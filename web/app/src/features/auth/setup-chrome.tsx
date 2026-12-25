import { AlertCircle, Check, GalleryVerticalEnd } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { getSetupSteps, type SetupAuthMode } from "./setup";
import { fetchAuthStatus, getCachedAuthStatus } from "./status";

export const setupInputClass =
  "flex h-[36px] w-full min-w-0 rounded-[6px] border border-[#e5e5e5] bg-transparent px-[12px] py-[4px] text-[14px] leading-[20px] text-[#0a0a0a] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] transition-[color,box-shadow,border-color] outline-none placeholder:text-[#737373] focus-visible:border-[#a3a3a3] focus-visible:ring-[3px] focus-visible:ring-[#a3a3a3]/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-[#dc2626] aria-invalid:ring-[3px] aria-invalid:ring-[#dc2626]/20 dark:border-white/15 dark:bg-white/[0.045] dark:text-[#fafafa] dark:placeholder:text-[#a3a3a3] dark:focus-visible:border-[#737373] dark:focus-visible:ring-[#737373]/50 dark:aria-invalid:border-[#ef4444] dark:aria-invalid:ring-[#ef4444]/30";

export const setupLabelClass =
  "text-[14px] leading-none font-medium text-[#0a0a0a] select-none dark:text-[#fafafa]";

export const setupDescriptionClass =
  "text-[13px] leading-[19px] font-normal text-[#737373] dark:text-[#a3a3a3]";

export const setupErrorTextClass =
  "text-[13px] leading-[18px] font-normal text-[#dc2626] dark:text-[#ef4444]";

export const setupPrimaryButtonClass =
  "mt-[4px] inline-flex h-[36px] w-full shrink-0 cursor-pointer items-center justify-center gap-[8px] rounded-[6px] bg-[#171717] px-[16px] text-[14px] font-medium whitespace-nowrap text-[#fafafa] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] transition-colors outline-none hover:bg-[#171717]/90 focus-visible:ring-[3px] focus-visible:ring-[#a3a3a3]/50 disabled:pointer-events-none disabled:opacity-50 dark:bg-[#e5e5e5] dark:text-[#171717] dark:hover:bg-[#e5e5e5]/90 dark:focus-visible:ring-[#737373]/50";

export function firstSetupError(value: string | string[] | undefined): string | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export function SetupPageFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-[24px] bg-white p-[24px] font-[family-name:var(--font-geist)] text-[#0a0a0a] antialiased md:p-[40px] dark:bg-[#09090b] dark:text-[#fafafa]">
      <div className="w-full max-w-[384px]">{children}</div>
    </div>
  );
}

export function SetupStepper({
  current = 0,
  steps: explicitSteps,
  status: explicitStatus,
}: {
  current?: number;
  steps?: readonly string[];
  status?: SetupAuthMode;
}) {
  const [status, setStatus] = useState<SetupAuthMode>(
    () => explicitStatus ?? getCachedAuthStatus() ?? null,
  );

  useEffect(() => {
    if (explicitSteps || explicitStatus !== undefined) return;
    let active = true;
    void fetchAuthStatus()
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch(() => {
        // Keep current fallback steps when status cannot be loaded.
      });
    return () => {
      active = false;
    };
  }, [explicitSteps, explicitStatus]);

  const resolvedSteps = explicitSteps ?? getSetupSteps(explicitStatus ?? status);

  return (
    <nav
      aria-label="Setup steps"
      className="flex items-center justify-center self-center whitespace-nowrap text-[12px] leading-[16px] text-[#737373] dark:text-[#a3a3a3]"
    >
      <ol className="flex items-center gap-[10px]">
        {resolvedSteps.map((step, index) => {
          const state = index < current ? "complete" : index === current ? "current" : "upcoming";
          const isCurrent = state === "current";
          const isComplete = state === "complete";
          return (
            <li
              key={step}
              aria-current={isCurrent ? "step" : undefined}
              className="flex shrink-0 items-center gap-[6px] whitespace-nowrap"
            >
              <span
                className={cn(
                  "inline-flex size-[20px] shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums",
                  isCurrent
                    ? "bg-[#171717] text-[#fafafa] dark:bg-[#fafafa] dark:text-[#171717]"
                    : isComplete
                      ? "bg-[#171717]/10 text-[#0a0a0a] dark:bg-white/15 dark:text-[#fafafa]"
                      : "border border-[#e5e5e5] bg-transparent text-[#737373] dark:border-white/20 dark:text-[#a3a3a3]",
                )}
              >
                {isComplete ? <Check className="size-[11px]" strokeWidth={2.5} /> : index + 1}
              </span>
              <span
                className={cn(
                  "whitespace-nowrap",
                  isCurrent
                    ? "font-medium text-[#0a0a0a] dark:text-[#fafafa]"
                    : isComplete
                      ? "hidden text-[#0a0a0a] sm:inline dark:text-[#fafafa]"
                      : "hidden sm:inline",
                )}
              >
                {step}
              </span>
              {index < resolvedSteps.length - 1 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "ml-[4px] h-px w-[16px] shrink-0",
                    isComplete
                      ? "bg-[#0a0a0a]/40 dark:bg-white/40"
                      : "bg-[#e5e5e5] dark:bg-white/15",
                  )}
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function SetupHeader({ title, description }: { title: string; description: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-[8px] text-center">
      <div className="flex size-[32px] items-center justify-center rounded-[6px] text-[#0a0a0a] dark:text-[#fafafa]">
        <GalleryVerticalEnd className="size-[24px]" strokeWidth={1.75} />
      </div>
      <h1 className="text-[20px] leading-[28px] font-bold tracking-[-0.015em] text-[#0a0a0a] dark:text-[#fafafa]">
        {title}
      </h1>
      <p className={setupDescriptionClass}>{description}</p>
    </div>
  );
}

export function SetupErrorBanner({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-[8px] rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.06] px-[12px] py-[10px] text-[13px] leading-[18px] text-[#dc2626] dark:border-[#ef4444]/30 dark:bg-[#ef4444]/10 dark:text-[#fca5a5]"
    >
      <AlertCircle className="mt-[1px] size-[15px] shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function SetupBrandFooter() {
  return (
    <p className="flex items-center justify-center gap-[10px] px-[24px] text-center text-[13px] leading-[20px] text-[#737373] dark:text-[#a3a3a3]">
      <span className="font-medium text-[#0a0a0a] dark:text-[#fafafa]">harsha</span>
      <span aria-hidden="true" className="text-[#d4d4d4] dark:text-white/25">
        |
      </span>
      <span>Team workspace</span>
    </p>
  );
}
