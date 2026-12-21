import { useNavigate } from "@tanstack/react-router";
import { Check, Eye, EyeOff, Loader2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { post } from "@/api/client";
import { cn } from "@/lib/utils";
import type { SetupAdminResponse } from "./api";
import { apiErrorState } from "./form";
import { minimumPasswordLength } from "./new-password-fields";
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

type FieldName = "fullName" | "email" | "password" | "passwordConfirmation";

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

  const fullNameError = firstSetupError(validationErrors.fullName);
  const emailError = firstSetupError(validationErrors.email);
  const passwordError = firstSetupError(validationErrors.password);
  const confirmError = firstSetupError(validationErrors.passwordConfirmation);
  const passwordLongEnough = password.length >= minimumPasswordLength;

  return (
    <div className={cn("flex flex-col gap-[24px]", className)} {...props}>
      <SetupStepper current={0} />

      <form ref={formRef} onSubmit={handleSubmit} noValidate>
        <div className="flex flex-col gap-[20px]">
          <SetupHeader
            title="Create the first admin"
            description="This account administers tester; team data access is granted separately."
          />

          {formMessage && <SetupErrorBanner message={formMessage} />}

          <div className="flex flex-col gap-[16px]">
            <div className="flex flex-col gap-[8px]">
              <label htmlFor={fullNameId} className={setupLabelClass}>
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
                className={setupInputClass}
              />
              {fullNameError && (
                <p id={`${fullNameId}-error`} role="alert" className={setupErrorTextClass}>
                  {fullNameError}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-[8px]">
              <label htmlFor={emailId} className={setupLabelClass}>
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
                className={setupInputClass}
              />
              {emailError && (
                <p id={`${emailId}-error`} role="alert" className={setupErrorTextClass}>
                  {emailError}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-[8px]">
              <label htmlFor={passwordId} className={setupLabelClass}>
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
                  className={cn(setupInputClass, "pr-[40px]")}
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
                <p id={`${passwordId}-error`} role="alert" className={setupErrorTextClass}>
                  {passwordError}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-[8px]">
              <label htmlFor={confirmId} className={setupLabelClass}>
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
                  className={cn(setupInputClass, "pr-[40px]")}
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
                <p id={`${confirmId}-error`} role="alert" className={setupErrorTextClass}>
                  {confirmError}
                </p>
              )}
            </div>

            <button type="submit" disabled={pending} className={setupPrimaryButtonClass}>
              {pending && <Loader2 className="size-[15px] animate-spin" />}
              {pending ? "Creating…" : "Create administrator and continue"}
            </button>
          </div>
        </div>
      </form>

      <SetupBrandFooter />
    </div>
  );
}
