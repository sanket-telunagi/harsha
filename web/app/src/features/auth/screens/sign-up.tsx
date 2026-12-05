import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  Acknowledgment,
  AuthForm,
  AuthLayout,
  CodeField,
  CodeList,
  FormMessage,
  Note,
  Notice,
  PageIntro,
  PasswordField,
  PrimaryAction,
  QrFrame,
  TextAction,
  TextField,
} from "ui";
import { get, post } from "@/api/client";
import type { SignUpResponse, StageResponse } from "../api";
import { apiErrorState, formDataRecord } from "../form";
import { navigateAfterFullSession } from "../navigate-after-auth";
import { invalidateAuthStatus } from "../status";

interface EnrollmentView {
  qrSvg: string;
  setupKey: string;
  recoveryCodes: string[];
}

export function SignUpScreen() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});
  const [enrollment, setEnrollment] = useState<EnrollmentView | null>(null);
  const [savedCodes, setSavedCodes] = useState(false);

  useEffect(() => {
    void get<{ qrSvg: string; setupKey: string }>("/api/auth/enrollment")
      .then((data) => {
        setEnrollment((current) => current ?? { ...data, recoveryCodes: [] });
      })
      .catch(() => {
        /* anonymous visitors stay on the account form */
      });
  }, []);

  if (enrollment) {
    return (
      <AuthLayout>
        <PageIntro
          eyebrow="Security enrollment"
          title="Secure your account"
          description="Scan the code, save the recovery codes, then enter a current authenticator code."
        />
        <QrFrame label="Authenticator setup code">
          <span className="contents" dangerouslySetInnerHTML={{ __html: enrollment.qrSvg }} />
        </QrFrame>
        <Notice title="Setup key">{enrollment.setupKey}</Notice>
        {enrollment.recoveryCodes.length > 0 && (
          <>
            <Notice title="Recovery codes">
              Each code signs in once if you lose the authenticator. They are shown only now.
            </Notice>
            <CodeList label="Recovery codes" codes={enrollment.recoveryCodes} />
          </>
        )}
        <AuthForm
          validationErrors={validationErrors}
          onSubmit={(event) => {
            event.preventDefault();
            if (enrollment.recoveryCodes.length > 0 && !savedCodes) return;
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
          {enrollment.recoveryCodes.length > 0 && (
            <Acknowledgment
              name="saved"
              isSelected={savedCodes}
              onChange={setSavedCodes}
              isRequired
            >
              I saved these recovery codes somewhere safe.
            </Acknowledgment>
          )}
          <CodeField name="code" label="6-digit verification code" isRequired />
          <PrimaryAction
            isDisabled={pending || (enrollment.recoveryCodes.length > 0 && !savedCodes)}
          >
            {pending ? "Verifying…" : "Verify and continue"}
          </PrimaryAction>
        </AuthForm>
        <TextAction href="/sign-in/recovery-code">Use a recovery code</TextAction>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <PageIntro
        eyebrow="New account"
        title="Create an account"
        description="Create your account, then request access to a team. Workspace data stays closed until a team owner approves you."
      />
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          const body = formDataRecord(event.currentTarget);
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post<SignUpResponse>("/api/auth/sign-up", {
            fullName: body.fullName,
            email: body.email,
            password: body.password,
            passwordConfirmation: body.passwordConfirmation,
          })
            .then(async (data) => {
              invalidateAuthStatus();
              if (data.stage === "full") {
                await navigateAfterFullSession(navigate, {
                  stage: "full",
                  next: data.next,
                  team: data.team,
                });
                return;
              }
              setEnrollment(data);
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
          name="fullName"
          label="Full name"
          placeholder="Ada Lovelace"
          autoComplete="name"
          isRequired
        />
        <TextField
          name="email"
          type="email"
          label="Work email"
          placeholder="you@company.com"
          autoComplete="email"
          isRequired
        />
        <PasswordField
          name="password"
          label="Password"
          autoComplete="new-password"
          description="Use at least 12 characters."
          isRequired
        />
        <PasswordField
          name="passwordConfirmation"
          label="Confirm password"
          autoComplete="new-password"
          isRequired
        />
        <PrimaryAction isDisabled={pending}>
          {pending ? "Creating account…" : "Create account"}
        </PrimaryAction>
      </AuthForm>
      <TextAction href="/sign-in" prompt="Already have an account?">
        Sign in
      </TextAction>
      <Note>A team owner must approve access before team data is available.</Note>
    </AuthLayout>
  );
}
