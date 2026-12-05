import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  AuthForm,
  AuthLayout,
  CodeField,
  FormMessage,
  InlineCode,
  Note,
  PageIntro,
  PasswordField,
  PrimaryAction,
  TextAction,
  TextField,
} from "ui";
import { post } from "@/api/client";
import type { StageResponse } from "../api";
import { apiErrorState, formDataRecord } from "../form";
import { navigateAfterFullSession } from "../navigate-after-auth";
import { fetchAuthStatus, invalidateAuthStatus } from "../status";

export function SignInScreen() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});
  const [emailReset, setEmailReset] = useState(false);

  useEffect(() => {
    void fetchAuthStatus()
      .then((status) => setEmailReset(status.passwordReset === "email"))
      .catch(() => setEmailReset(false));
  }, []);

  return (
    <AuthLayout>
      <PageIntro
        title="Welcome back"
        description="Sign in with your work email. New accounts can be created from this page."
        align="center"
      />
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          const body = formDataRecord(event.currentTarget);
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post<StageResponse>("/api/auth/sign-in", {
            email: body.email,
            password: body.password,
          })
            .then(async (stage) => {
              invalidateAuthStatus();
              if (stage.stage === "full") {
                await navigateAfterFullSession(navigate, stage);
                return;
              }
              await navigate({ to: "/sign-in/verify" });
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
          name="email"
          type="email"
          label="Work email"
          placeholder="you@company.com"
          autoComplete="username"
          isRequired
        />
        <PasswordField
          name="password"
          label="Password"
          autoComplete="current-password"
          isRequired
        />
        {emailReset && <TextAction href="/reset-password">Forgot password?</TextAction>}
        <PrimaryAction isDisabled={pending}>{pending ? "Continuing…" : "Continue"}</PrimaryAction>
      </AuthForm>
      {!emailReset && (
        <Note>
          Password reset email is not configured. On this machine, run{" "}
          <InlineCode>tester reset-password you@company.com</InlineCode>.
        </Note>
      )}
      <TextAction href="/sign-up" prompt="New to tester?">
        Create an account
      </TextAction>
      <Note>Your account must belong to an active team to access workspace features.</Note>
    </AuthLayout>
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
