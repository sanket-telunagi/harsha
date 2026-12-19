import { useNavigate } from "@tanstack/react-router";
import { AlertCircle, Check, Eye, EyeOff, GalleryVerticalEnd, Loader2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { post } from "@/api/client";
import { cn } from "@/lib/utils";
import type { SetupAdminResponse } from "./api";
import { apiErrorState } from "./form";
import { minimumPasswordLength } from "./new-password-fields";
import { setupSteps } from "./setup";
import { invalidateAuthStatus } from "./status";

type FieldName = "fullName" | "email" | "password" | "passwordConfirmation";

const inputClass =
  "flex h-[36px] w-full min-w-0 rounded-[6px] border border-[#e5e5e5] bg-transparent px-[12px] py-[4px] text-[14px] leading-[20px] text-[#0a0a0a] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] transition-[color,box-shadow,border-color] outline-none placeholder:text-[#737373] focus-visible:border-[#a3a3a3] focus-visible:ring-[3px] focus-visible:ring-[#a3a3a3]/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-[#dc2626] aria-invalid:ring-[3px] aria-invalid:ring-[#dc2626]/20 dark:border-white/15 dark:bg-white/[0.045] dark:text-[#fafafa] dark:placeholder:text-[#a3a3a3] dark:focus-visible:border-[#737373] dark:focus-visible:ring-[#737373]/50 dark:aria-invalid:border-[#ef4444] dark:aria-invalid:ring-[#ef4444]/30";

const labelClass =
  "text-[14px] leading-none font-medium text-[#0a0a0a] select-none dark:text-[#fafafa]";

const descriptionClass =
  "text-[13px] leading-[19px] font-normal text-[#737373] dark:text-[#a3a3a3]";

const errorTextClass = "text-[13px] leading-[18px] font-normal text-[#dc2626] dark:text-[#ef4444]";

function firstError(value: string | string[] | undefined): string | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export function SetupAdminForm({ className, ...props }: React.ComponentProps<"div">) {
  const navigate = useNavigate();
  const idPrefix = useId();
  const formRef = useRef<HTMLFormElement>(null);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});

  const fullNameId = `${idPrefix}-full-name`;
  const emailId = `${idPrefix}-email`;
  const passwordId = `${idPrefix}-password`;
  const passwordDescId = `${idPrefix}-password-desc`;
  const confirmId = `${idPrefix}-confirm-password`;

  function clearFieldError(name: FieldName) {
    setValidationErrors((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }

  function validateClient(): Record<string, string> {
    const errors: Record<string, string> = {};
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      errors.fullName = "Enter your full name.";
    }
    if (!trimmedEmail) {
      errors.email = "Enter your work email address.";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = "Enter a valid email address.";
    }
    if (!password) {
      errors.password = "Create a password.";
    } else if (password.length < minimumPasswordLength) {
      errors.password = `Password must be at least ${minimumPasswordLength} characters.`;
    }
    if (!passwordConfirmation) {
      errors.passwordConfirmation = "Confirm your password.";
    } else if (passwordConfirmation !== password) {
      errors.passwordConfirmation = "Passwords do not match.";
    }

    return errors;
  }

  function focusFirstInvalid(errors: Record<string, string>) {
    const order: FieldName[] = ["fullName", "email", "password", "passwordConfirmation"];
    const first = order.find((key) => errors[key]);
    if (!first) return;
    const el = formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`);
    el?.focus();
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const clientErrors = validateClient();
    if (Object.keys(clientErrors).length > 0) {
      setFormMessage(null);
      setValidationErrors(clientErrors);
      focusFirstInvalid(clientErrors);
      return;
    }

    setPending(true);
    setFormMessage(null);
    setValidationErrors({});

    void post<SetupAdminResponse>("/api/setup/administrator", {
      fullName: fullName.trim(),
      email: email.trim(),
      password,
      passwordConfirmation,
    })
      .then(async (data) => {
        invalidateAuthStatus();
        if (data.setupStep === "ready") {
          await navigate({ to: "/sign-in" });
          return;
        }
        await navigate({ to: "/setup/authenticator" });
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage);
        setValidationErrors(state.validationErrors);
      })
      .finally(() => setPending(false));
  }

  const fullNameError = firstError(validationErrors.fullName);
  const emailError = firstError(validationErrors.email);
  const passwordError = firstError(validationErrors.password);
  const confirmError = firstError(validationErrors.passwordConfirmation);
  const passwordLongEnough = password.length >= minimumPasswordLength;

  return (
    <div className={cn("flex flex-col gap-[24px]", className)} {...props}>
      <nav
        aria-label="Setup steps"
        className="flex items-center justify-center self-center whitespace-nowrap text-[12px] leading-[16px] text-[#737373] dark:text-[#a3a3a3]"
      >
        <ol className="flex items-center gap-[10px]">
          {setupSteps.map((step, index) => {
            const isCurrent = index === 0;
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
                      : "border border-[#e5e5e5] bg-transparent text-[#737373] dark:border-white/20 dark:text-[#a3a3a3]",
                  )}
                >
                  {index + 1}
                </span>
                <span
                  className={cn(
                    "whitespace-nowrap",
                    isCurrent
                      ? "font-medium text-[#0a0a0a] dark:text-[#fafafa]"
                      : "hidden sm:inline",
                  )}
                >
                  {step}
                </span>
                {index < setupSteps.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="ml-[4px] h-px w-[16px] shrink-0 bg-[#e5e5e5] dark:bg-white/15"
                  />
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      <form ref={formRef} onSubmit={handleSubmit} noValidate>
        <div className="flex flex-col gap-[20px]">
          <div className="flex flex-col items-center gap-[8px] text-center">
            <div className="flex size-[32px] items-center justify-center rounded-[6px] text-[#0a0a0a] dark:text-[#fafafa]">
              <GalleryVerticalEnd className="size-[24px]" strokeWidth={1.75} />
            </div>
            <h1 className="text-[20px] leading-[28px] font-bold tracking-[-0.015em] text-[#0a0a0a] dark:text-[#fafafa]">
              Create the first admin
            </h1>
            <p className={descriptionClass}>
              This account administers tester; team data access is granted separately.
            </p>
          </div>

          {formMessage && (
            <div
              role="alert"
              className="flex items-start gap-[8px] rounded-[6px] border border-[#dc2626]/25 bg-[#dc2626]/[0.06] px-[12px] py-[10px] text-[13px] leading-[18px] text-[#dc2626] dark:border-[#ef4444]/30 dark:bg-[#ef4444]/10 dark:text-[#fca5a5]"
            >
              <AlertCircle className="mt-[1px] size-[15px] shrink-0" />
              <span>{formMessage}</span>
            </div>
          )}

          <div className="flex flex-col gap-[16px]">
            <div className="flex flex-col gap-[8px]">
              <label htmlFor={fullNameId} className={labelClass}>
                Full name
              </label>
              <input
                id={fullNameId}
                name="fullName"
                type="text"
                autoComplete="name"
                autoCapitalize="words"
                placeholder="Jane Doe"
                required
                value={fullName}
                onChange={(event) => {
                  setFullName(event.target.value);
                  clearFieldError("fullName");
                }}
                aria-invalid={fullNameError ? true : undefined}
                aria-describedby={fullNameError ? `${fullNameId}-error` : undefined}
                disabled={pending}
                className={inputClass}
              />
              {fullNameError && (
                <p id={`${fullNameId}-error`} role="alert" className={errorTextClass}>
                  {fullNameError}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-[8px]">
              <label htmlFor={emailId} className={labelClass}>
                Work email
              </label>
              <input
                id={emailId}
                name="email"
                type="email"
                autoComplete="username"
                placeholder="you@company.com"
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  clearFieldError("email");
                }}
                aria-invalid={emailError ? true : undefined}
                aria-describedby={emailError ? `${emailId}-error` : undefined}
                disabled={pending}
                className={inputClass}
              />
              {emailError && (
                <p id={`${emailId}-error`} role="alert" className={errorTextClass}>
                  {emailError}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-[8px]">
              <label htmlFor={passwordId} className={labelClass}>
                Password
              </label>
              <div className="relative">
                <input
                  id={passwordId}
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  minLength={minimumPasswordLength}
                  required
                  value={password}
                  onChange={(event) => {
                    const value = event.target.value;
                    setPassword(value);
                    clearFieldError("password");
                    if (passwordConfirmation && value === passwordConfirmation) {
                      clearFieldError("passwordConfirmation");
                    }
                  }}
                  aria-invalid={passwordError ? true : undefined}
                  aria-describedby={
                    passwordError ? `${passwordDescId} ${passwordId}-error` : passwordDescId
                  }
                  disabled={pending}
                  className={cn(inputClass, "pr-[40px]")}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  disabled={pending}
                  className="absolute top-1/2 right-[4px] flex size-[28px] -translate-y-1/2 cursor-pointer items-center justify-center rounded-[4px] text-[#737373] transition-colors outline-none hover:text-[#0a0a0a] focus-visible:ring-[2px] focus-visible:ring-[#a3a3a3]/60 disabled:pointer-events-none disabled:opacity-50 dark:text-[#a3a3a3] dark:hover:text-[#fafafa]"
                >
                  {showPassword ? (
                    <EyeOff className="size-[16px]" />
                  ) : (
                    <Eye className="size-[16px]" />
                  )}
                </button>
              </div>
              <p
                id={passwordDescId}
                className={cn(
                  "flex items-start gap-[6px] text-[12px] leading-[17px]",
                  passwordLongEnough
                    ? "text-[#15803d] dark:text-[#4ade80]"
                    : "text-[#737373] dark:text-[#a3a3a3]",
                )}
              >
                {passwordLongEnough && <Check className="mt-[2px] size-[13px] shrink-0" />}
                <span>
                  At least {minimumPasswordLength} characters. Checked against an offline
                  compromised-password list.
                </span>
              </p>
              {passwordError && (
                <p id={`${passwordId}-error`} role="alert" className={errorTextClass}>
                  {passwordError}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-[8px]">
              <label htmlFor={confirmId} className={labelClass}>
                Confirm password
              </label>
              <div className="relative">
                <input
                  id={confirmId}
                  name="passwordConfirmation"
                  type={showConfirmation ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  value={passwordConfirmation}
                  onChange={(event) => {
                    const value = event.target.value;
                    setPasswordConfirmation(value);
                    if (value === password) {
                      clearFieldError("passwordConfirmation");
                    }
                  }}
                  onBlur={() => {
                    if (passwordConfirmation && passwordConfirmation !== password) {
                      setValidationErrors((prev) => ({
                        ...prev,
                        passwordConfirmation: "Passwords do not match.",
                      }));
                    }
                  }}
                  aria-invalid={confirmError ? true : undefined}
                  aria-describedby={confirmError ? `${confirmId}-error` : undefined}
                  disabled={pending}
                  className={cn(inputClass, "pr-[40px]")}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmation((prev) => !prev)}
                  aria-label={showConfirmation ? "Hide confirm password" : "Show confirm password"}
                  aria-pressed={showConfirmation}
                  disabled={pending}
                  className="absolute top-1/2 right-[4px] flex size-[28px] -translate-y-1/2 cursor-pointer items-center justify-center rounded-[4px] text-[#737373] transition-colors outline-none hover:text-[#0a0a0a] focus-visible:ring-[2px] focus-visible:ring-[#a3a3a3]/60 disabled:pointer-events-none disabled:opacity-50 dark:text-[#a3a3a3] dark:hover:text-[#fafafa]"
                >
                  {showConfirmation ? (
                    <EyeOff className="size-[16px]" />
                  ) : (
                    <Eye className="size-[16px]" />
                  )}
                </button>
              </div>
              {confirmError && (
                <p id={`${confirmId}-error`} role="alert" className={errorTextClass}>
                  {confirmError}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={pending}
              className="mt-[4px] inline-flex h-[36px] w-full shrink-0 cursor-pointer items-center justify-center gap-[8px] rounded-[6px] bg-[#171717] px-[16px] text-[14px] font-medium whitespace-nowrap text-[#fafafa] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] transition-colors outline-none hover:bg-[#171717]/90 focus-visible:ring-[3px] focus-visible:ring-[#a3a3a3]/50 disabled:pointer-events-none disabled:opacity-50 dark:bg-[#e5e5e5] dark:text-[#171717] dark:hover:bg-[#e5e5e5]/90 dark:focus-visible:ring-[#737373]/50"
            >
              {pending && <Loader2 className="size-[15px] animate-spin" />}
              {pending ? "Creating…" : "Create administrator and continue"}
            </button>
          </div>
        </div>
      </form>

      <p className="flex items-center justify-center gap-[10px] px-[24px] text-center text-[13px] leading-[20px] text-[#737373] dark:text-[#a3a3a3]">
        <span className="font-medium text-[#0a0a0a] dark:text-[#fafafa]">harsha</span>
        <span aria-hidden="true" className="text-[#d4d4d4] dark:text-white/25">
          |
        </span>
        <span>Team workspace</span>
      </p>
    </div>
  );
}
