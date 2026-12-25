import { useNavigate } from "@tanstack/react-router";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { post } from "@/api/client";
import { cn } from "@/lib/utils";
import type { SetupTokenResponse } from "./api";
import { DevResetButton } from "./dev-reset";
import { apiErrorState } from "./form";
import {
  firstSetupError,
  SetupBrandFooter,
  SetupErrorBanner,
  SetupHeader,
  SetupStepper,
  setupErrorTextClass,
  setupInputClass,
  setupLabelClass,
  setupPrimaryButtonClass,
} from "./setup-chrome";
import { invalidateAuthStatus } from "./status";

function readInitialTokenFromUrl(): string {
  if (typeof window === "undefined") return "";
  try {
    return new URLSearchParams(window.location.search).get("token")?.trim() ?? "";
  } catch {
    return "";
  }
}

export function SetupTokenForm({ className, ...props }: React.ComponentProps<"div">) {
  const navigate = useNavigate();
  const idPrefix = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [setupToken, setSetupToken] = useState(readInitialTokenFromUrl);
  const [showToken, setShowToken] = useState(false);
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});

  const tokenId = `${idPrefix}-setup-token`;
  const tokenDescId = `${idPrefix}-setup-token-desc`;
  const tokenError = firstSetupError(validationErrors.setupToken);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const trimmed = setupToken.trim();
    if (!trimmed) {
      setFormMessage(null);
      setValidationErrors({ setupToken: "Enter your one-time setup token." });
      inputRef.current?.focus();
      return;
    }

    setPending(true);
    setFormMessage(null);
    setValidationErrors({});

    void post<SetupTokenResponse>("/api/setup/token", { setupToken: trimmed })
      .then(async () => {
        invalidateAuthStatus();
        await navigate({ to: "/setup/administrator" });
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage);
        setValidationErrors(state.validationErrors);
      })
      .finally(() => setPending(false));
  }

  return (
    <div className={cn("flex flex-col gap-[24px]", className)} {...props}>
      <SetupStepper current={0} />

      <form onSubmit={handleSubmit} noValidate>
        <div className="flex flex-col gap-[20px]">
          <SetupHeader
            title="First-time setup"
            description="Verify your single-use setup token to create the first platform administrator."
          />

          {formMessage && <SetupErrorBanner message={formMessage} />}

          <div className="flex flex-col gap-[16px]">
            <div className="flex flex-col gap-[8px]">
              <label htmlFor={tokenId} className={setupLabelClass}>
                One-time setup token
              </label>
              <div className="relative">
                <input
                  ref={inputRef}
                  id={tokenId}
                  name="setupToken"
                  type={showToken ? "text" : "password"}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="tst_setup_..."
                  required
                  value={setupToken}
                  onChange={(event) => {
                    setSetupToken(event.target.value);
                    setValidationErrors((prev) => {
                      if (!("setupToken" in prev)) return prev;
                      const next = { ...prev };
                      delete next.setupToken;
                      return next;
                    });
                  }}
                  aria-invalid={tokenError ? true : undefined}
                  aria-describedby={tokenError ? `${tokenDescId} ${tokenId}-error` : tokenDescId}
                  disabled={pending}
                  className={cn(setupInputClass, "pr-[40px] font-mono text-[13px]")}
                />
                <button
                  type="button"
                  onClick={() => setShowToken((prev) => !prev)}
                  aria-label={showToken ? "Hide setup token" : "Show setup token"}
                  aria-pressed={showToken}
                  disabled={pending}
                  className="absolute top-1/2 right-[4px] flex size-[28px] -translate-y-1/2 cursor-pointer items-center justify-center rounded-[4px] text-[#737373] transition-colors outline-none hover:text-[#0a0a0a] focus-visible:ring-[2px] focus-visible:ring-[#a3a3a3]/60 disabled:pointer-events-none disabled:opacity-50 dark:text-[#a3a3a3] dark:hover:text-[#fafafa]"
                >
                  {showToken ? (
                    <EyeOff className="size-[16px]" />
                  ) : (
                    <Eye className="size-[16px]" />
                  )}
                </button>
              </div>
              <p
                id={tokenDescId}
                className="text-[12px] leading-[17px] text-[#737373] dark:text-[#a3a3a3]"
              >
                Run{" "}
                <code className="rounded-[4px] border border-[#e5e5e5] bg-[#f5f5f5] px-[5px] py-[1px] font-mono text-[11px] text-[#0a0a0a] dark:border-white/15 dark:bg-white/[0.06] dark:text-[#fafafa]">
                  tester setup
                </code>{" "}
                on this machine to print a single-use token. Setup is available only from loopback
                and expires after one hour.
              </p>
              {tokenError && (
                <p id={`${tokenId}-error`} role="alert" className={setupErrorTextClass}>
                  {tokenError}
                </p>
              )}
            </div>

            <button type="submit" disabled={pending} className={setupPrimaryButtonClass}>
              {pending && <Loader2 className="size-[15px] animate-spin" />}
              {pending ? "Verifying…" : "Continue setup"}
            </button>
          </div>
        </div>
      </form>

      <div className="flex flex-col items-center gap-[12px]">
        <div className="dark:[--color-primary:#fafafa] dark:[--color-secondary:#a3a3a3]">
          <DevResetButton />
        </div>
        <SetupBrandFooter />
      </div>
    </div>
  );
}
