import { Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, Eye, EyeOff, GalleryVerticalEnd, Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  AuthForm,
  AuthLayout,
  CodeField,
  FormMessage,
  PageIntro,
  PrimaryAction,
  TextAction,
  TextField,
} from "ui";
import { post } from "@/api/client";
import { cn } from "@/lib/utils";
import type { StageResponse } from "../api";
import { apiErrorState, formDataRecord } from "../form";
import { safeReturnPath } from "../guard";
import { navigateAfterFullSession } from "../navigate-after-auth";
import { fetchAuthStatus, invalidateAuthStatus } from "../status";

const inputClass =
  "flex h-[36px] w-full min-w-0 rounded-[6px] border border-[#e5e5e5] bg-transparent px-[12px] py-[4px] text-[14px] leading-[20px] text-[#0a0a0a] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] transition-[color,box-shadow,border-color] outline-none placeholder:text-[#737373] focus-visible:border-[#a3a3a3] focus-visible:ring-[3px] focus-visible:ring-[#a3a3a3]/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-[#dc2626] aria-invalid:ring-[3px] aria-invalid:ring-[#dc2626]/20 dark:border-white/15 dark:bg-white/[0.045] dark:text-[#fafafa] dark:placeholder:text-[#a3a3a3] dark:focus-visible:border-[#737373] dark:focus-visible:ring-[#737373]/50 dark:aria-invalid:border-[#ef4444] dark:aria-invalid:ring-[#ef4444]/30";

const labelClass =
  "text-[14px] leading-none font-medium text-[#0a0a0a] select-none dark:text-[#fafafa]";

const errorTextClass = "text-[13px] leading-[18px] font-normal text-[#dc2626] dark:text-[#ef4444]";

function firstError(value: string | string[] | undefined): string | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export function SignInScreen() {
  const navigate = useNavigate();
  const idPrefix = useId();
  const formRef = useRef<HTMLFormElement>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});
  const [emailReset, setEmailReset] = useState(false);

  const emailId = `${idPrefix}-email`;
  const passwordId = `${idPrefix}-password`;

  useEffect(() => {
    void fetchAuthStatus()
      .then((status) => setEmailReset(status.passwordReset === "email"))
      .catch(() => setEmailReset(false));
  }, []);

  function clearFieldError(name: "email" | "password") {
    setValidationErrors((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const errors: Record<string, string> = {};
    const trimmedEmail = email.trim();
    if (!trimmedEmail) errors.email = "Enter your work email address.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail))
      errors.email = "Enter a valid email address.";
    if (!password) errors.password = "Enter your password.";

    if (Object.keys(errors).length > 0) {
      setFormMessage(null);
      setValidationErrors(errors);
      const first = errors.email ? "email" : "password";
      formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
      return;
    }

    setPending(true);
    setFormMessage(null);
    setValidationErrors({});
    void post<StageResponse>("/api/auth/sign-in", {
      email: trimmedEmail,
      password,
    })
      .then(async (stage) => {
        invalidateAuthStatus();
        if (stage.stage === "full") {
          await navigateAfterFullSession(navigate, stage);
          return;
        }
        const next = safeReturnPath(new URLSearchParams(window.location.search).get("next"));
        await navigate({ to: "/sign-in/verify", search: next ? { next } : undefined });
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage);
        setValidationErrors(state.validationErrors);
      })
      .finally(() => setPending(false));
  }

  const emailError = firstError(validationErrors.email);
  const passwordError = firstError(validationErrors.password);

  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-[24px] bg-white p-[24px] font-[family-name:var(--font-geist)] text-[#0a0a0a] antialiased md:p-[40px] dark:bg-[#09090b] dark:text-[#fafafa]">
      <div className="w-full max-w-[384px]">
        <div className="flex flex-col gap-[24px]">
          <form ref={formRef} onSubmit={handleSubmit} noValidate>
            <div className="flex flex-col gap-[20px]">
              <div className="flex flex-col items-center gap-[8px] text-center">
                <div className="flex size-[32px] items-center justify-center rounded-[6px] text-[#0a0a0a] dark:text-[#fafafa]">
                  <GalleryVerticalEnd className="size-[24px]" strokeWidth={1.75} />
                </div>
                <h1 className="text-[20px] leading-[28px] font-bold tracking-[-0.015em] text-[#0a0a0a] dark:text-[#fafafa]">
                  Welcome back
                </h1>
                <p className="text-[13px] leading-[19px] font-normal text-[#737373] dark:text-[#a3a3a3]">
                  New to harsha?{" "}
                  <Link
                    to="/sign-up"
                    className="font-medium text-[#0a0a0a] underline underline-offset-4 hover:text-[#404040] dark:text-[#fafafa] dark:hover:text-[#d4d4d4]"
                  >
                    Create an account
                  </Link>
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
                  <div className="flex items-center justify-between gap-[8px]">
                    <label htmlFor={passwordId} className={labelClass}>
                      Password
                    </label>
                    {emailReset && (
                      <Link
                        to="/reset-password"
                        className="text-[12px] leading-none text-[#737373] underline-offset-4 hover:text-[#0a0a0a] hover:underline dark:text-[#a3a3a3] dark:hover:text-[#fafafa]"
                      >
                        Forgot password?
                      </Link>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id={passwordId}
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        clearFieldError("password");
                      }}
                      aria-invalid={passwordError ? true : undefined}
                      aria-describedby={passwordError ? `${passwordId}-error` : undefined}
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
                  {passwordError && (
                    <p id={`${passwordId}-error`} role="alert" className={errorTextClass}>
                      {passwordError}
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={pending}
                  className="mt-[4px] inline-flex h-[36px] w-full shrink-0 cursor-pointer items-center justify-center gap-[8px] rounded-[6px] bg-[#171717] px-[16px] text-[14px] font-medium whitespace-nowrap text-[#fafafa] shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] transition-colors outline-none hover:bg-[#171717]/90 focus-visible:ring-[3px] focus-visible:ring-[#a3a3a3]/50 disabled:pointer-events-none disabled:opacity-50 dark:bg-[#e5e5e5] dark:text-[#171717] dark:hover:bg-[#e5e5e5]/90 dark:focus-visible:ring-[#737373]/50"
                >
                  {pending && <Loader2 className="size-[15px] animate-spin" />}
                  {pending ? "Continuing…" : "Continue"}
                </button>
              </div>
            </div>
          </form>

          <div className="flex flex-col gap-[8px] text-center text-[12px] leading-[18px] text-[#737373] dark:text-[#a3a3a3]">
            {!emailReset && (
              <p>
                Reset password locally:{" "}
                <code className="inline-block whitespace-nowrap rounded-[4px] bg-[#f5f5f5] px-[6px] py-[1px] font-mono text-[11px] text-[#0a0a0a] dark:bg-white/10 dark:text-[#fafafa]">
                  tester reset-password you@company.com
                </code>
              </p>
            )}
            <p>Active team membership required.</p>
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

export function VerifyAuthenticatorScreen() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});

  return (
    <AuthLayout>
      <PageIntro
        eyebrow="Multi-factor authentication"
        title="Verify it’s you"
        description="Enter the 6-digit code from your authenticator app."
      />
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          const body = formDataRecord(event.currentTarget);
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post<StageResponse>("/api/auth/verify", { code: body.code })
            .then(async (stage) => {
              await navigateAfterFullSession(navigate, stage);
            })
            .catch((error: unknown) => {
              const state = apiErrorState(error);
              setFormMessage(state.formMessage);
              setValidationErrors(state.validationErrors);
            })
            .finally(() => setPending(false));
        }}
      >
        {formMessage && <FormMessage>{formMessage}</FormMessage>}
        <CodeField name="code" label="Authentication code" isRequired />
        <PrimaryAction isDisabled={pending}>
          {pending ? "Verifying…" : "Verify and continue"}
        </PrimaryAction>
      </AuthForm>
      <TextAction href="/sign-in/recovery-code">Use a recovery code</TextAction>
      <TextAction href="/sign-in">Use a different account</TextAction>
    </AuthLayout>
  );
}

export function RecoveryCodeScreen() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});

  return (
    <AuthLayout>
      <PageIntro
        eyebrow="Account recovery"
        title="Use a recovery code"
        description="Each code can be used once. Its use will be recorded."
      />
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          const body = formDataRecord(event.currentTarget);
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post<StageResponse>("/api/auth/recovery-code", {
            recoveryCode: body.recoveryCode,
          })
            .then(async (stage) => {
              await navigateAfterFullSession(navigate, stage);
            })
            .catch((error: unknown) => {
              const state = apiErrorState(error);
              setFormMessage(state.formMessage);
              setValidationErrors(state.validationErrors);
            })
            .finally(() => setPending(false));
        }}
      >
        {formMessage && <FormMessage>{formMessage}</FormMessage>}
        <TextField
          name="recoveryCode"
          label="Recovery code"
          placeholder="XXXX-XXXX-XXXX"
          autoComplete="off"
          autoCapitalize="characters"
          isRequired
        />
        <PrimaryAction isDisabled={pending}>
          {pending ? "Verifying…" : "Verify recovery code"}
        </PrimaryAction>
      </AuthForm>
      <TextAction href="/sign-in/verify">Use authenticator instead</TextAction>
    </AuthLayout>
  );
}
