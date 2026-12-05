import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  Acknowledgment,
  AuthForm,
  AuthLayout,
  CodeField,
  CodeList,
  FormMessage,
  InlineCode,
  Notice,
  PageIntro,
  PrimaryAction,
  PrimaryLink,
  QrFrame,
  SetupSteps,
  TextAction,
  TextField,
} from "ui";
import { post } from "@/api/client";
import type {
  SetupAdminResponse,
  SetupAuthenticatorResponse,
  SetupRecoveryCodesResponse,
  SetupTokenResponse,
} from "../api";
import { DevResetButton } from "../dev-reset";
import { apiErrorState, formDataRecord } from "../form";
import { minimumPasswordLength, NewPasswordFields } from "../new-password-fields";
import { setupEyebrow, setupSteps } from "../setup";
import { invalidateAuthStatus } from "../status";

function steps(current: number) {
  return <SetupSteps steps={setupSteps} current={current} />;
}

export function SetupTokenScreen() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});

  return (
    <AuthLayout steps={steps(0)}>
      <PageIntro
        eyebrow={setupEyebrow}
        title="First-time setup"
        description="Create the first platform administrator for this installation."
      />
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const body = formDataRecord(form);
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post<SetupTokenResponse>("/api/setup/token", {
            setupToken: body.setupToken,
          })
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
        }}
      >
        {formMessage && <FormMessage>{formMessage}</FormMessage>}
        <TextField
          name="setupToken"
          label="One-time setup token"
          autoComplete="off"
          description={
            <>
              Run <InlineCode>tester setup</InlineCode> on this machine to print a single-use token.
              Setup is available only from this machine, and the token expires after one hour.
            </>
          }
          isRequired
        />
        <PrimaryAction isDisabled={pending}>
          {pending ? "Continuing…" : "Continue setup"}
        </PrimaryAction>
      </AuthForm>
      <DevResetButton />
    </AuthLayout>
  );
}

export function SetupAdministratorScreen() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});

  return (
    <AuthLayout steps={steps(0)}>
      <PageIntro
        eyebrow={[setupEyebrow, "Administrator"]}
        title="Create the first admin"
        description="This account administers tester; team data access is granted separately."
      />
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          const body = formDataRecord(event.currentTarget);
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post<SetupAdminResponse>("/api/setup/administrator", {
            fullName: body.fullName,
            email: body.email,
            password: body.password,
            passwordConfirmation: body.passwordConfirmation,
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
        }}
      >
        {formMessage && <FormMessage>{formMessage}</FormMessage>}
        <TextField
          name="fullName"
          label="Full name"
          autoComplete="name"
          autoCapitalize="words"
          isRequired
        />
        <TextField
          name="email"
          type="email"
          label="Work email"
          placeholder="you@company.com"
          autoComplete="username"
          isRequired
        />
        <NewPasswordFields
          label="Password"
          confirmationLabel="Confirm password"
          description={`At least ${minimumPasswordLength} characters. Checked against an offline compromised-password list.`}
        />
        <PrimaryAction isDisabled={pending}>
          {pending ? "Creating…" : "Create administrator and continue"}
        </PrimaryAction>
      </AuthForm>
    </AuthLayout>
  );
}

export function SetupAuthenticatorScreen() {
  const navigate = useNavigate();
  const [keyVisible, setKeyVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [loadingQr, setLoadingQr] = useState(true);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [setupKey, setSetupKey] = useState<string | null>(null);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    void post<SetupAuthenticatorResponse>("/api/setup/authenticator")
      .then((data) => {
        setQrSvg(data.qrSvg);
        setSetupKey(data.setupKey);
      })
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage);
      })
      .finally(() => setLoadingQr(false));
  }, []);

  return (
    <AuthLayout steps={steps(1)}>
      <PageIntro
        eyebrow={[setupEyebrow, "Authenticator"]}
        title="Secure the admin account"
        description="Scan the setup code with an authenticator app, then verify a current code."
      />
      <QrFrame label="Authenticator setup code">
        {loadingQr ? (
          "Loading…"
        ) : qrSvg ? (
          // SVG is generated by this installation's API.
          <span className="contents" dangerouslySetInnerHTML={{ __html: qrSvg }} />
        ) : null}
      </QrFrame>
      <TextAction onPress={() => setKeyVisible((value) => !value)}>
        {keyVisible ? "Hide setup key" : "Can’t scan? Show setup key"}
      </TextAction>
      {keyVisible && setupKey && <CodeList label="Setup key" codes={[setupKey]} columns={1} />}
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          const body = formDataRecord(event.currentTarget);
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post<SetupTokenResponse>("/api/setup/authenticator/verify", {
            code: body.code,
          })
            .then(async () => {
              invalidateAuthStatus();
              await navigate({ to: "/setup/recovery-codes" });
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
        <CodeField name="code" label="6-digit verification code" isRequired />
        <PrimaryAction isDisabled={pending || loadingQr}>
          {pending ? "Verifying…" : "Verify and continue"}
        </PrimaryAction>
      </AuthForm>
    </AuthLayout>
  );
}

export function SetupRecoveryCodesScreen() {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const [codes, setCodes] = useState<string[]>([]);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    void post<SetupRecoveryCodesResponse>("/api/setup/recovery-codes")
      .then((data) => setCodes(data.codes))
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage);
      });
  }, []);

  return (
    <AuthLayout steps={steps(2)}>
      <PageIntro
        eyebrow={[setupEyebrow, "Recovery codes"]}
        title="Save your recovery codes"
        description="Each code signs in once if you lose your authenticator. They are shown only now."
      />
      {codes.length > 0 && <CodeList label="Recovery codes" codes={codes} />}
      {codes.length > 0 && (
        <TextAction
          onPress={() => {
            void navigator.clipboard.writeText(codes.join("\n")).then(() => setCopied(true));
          }}
        >
          {copied ? "Copied" : "Copy codes"}
        </TextAction>
      )}
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post("/api/setup/complete", { saved: true })
            .then(async () => {
              invalidateAuthStatus();
              await navigate({ to: "/setup/complete" });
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
        <Acknowledgment name="saved" isRequired>
          I saved these codes somewhere safe.
        </Acknowledgment>
        <PrimaryAction isDisabled={pending || codes.length === 0}>
          {pending ? "Finishing…" : "Continue"}
        </PrimaryAction>
      </AuthForm>
    </AuthLayout>
  );
}

export function SetupCompleteScreen() {
  return (
    <AuthLayout steps={steps(3)}>
      <PageIntro
        eyebrow={[setupEyebrow, "Complete"]}
        title="Admin account ready"
        description="The first platform administrator is configured and MFA is enrolled."
      />
      <Notice title="Before inviting the team">
        Install a trusted TLS certificate, create teams, invite named users, and grant only the
        roles they need. Platform admin does not imply team data access.
      </Notice>
      <PrimaryLink href="/sign-in">Continue to sign in</PrimaryLink>
    </AuthLayout>
  );
}
