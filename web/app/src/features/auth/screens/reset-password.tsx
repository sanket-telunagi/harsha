import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  AuthForm,
  AuthLayout,
  FormMessage,
  InlineCode,
  Note,
  Notice,
  PageIntro,
  PrimaryAction,
  PrimaryLink,
  TextAction,
  TextField,
} from "ui";
import { post } from "@/api/client";
import { apiErrorState, formDataRecord } from "../form";
import { minimumPasswordLength, NewPasswordFields } from "../new-password-fields";
import { fetchAuthStatus } from "../status";

const recovery = "Account recovery";

export function ResetPasswordScreen() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [emailReset, setEmailReset] = useState<boolean | null>(null);

  useEffect(() => {
    void fetchAuthStatus()
      .then((status) => setEmailReset(status.passwordReset === "email"))
      .catch(() => setEmailReset(false));
  }, []);

  if (emailReset === false) {
    return (
      <AuthLayout>
        <PageIntro
          eyebrow={recovery}
          title="Reset your password"
          description="Mail delivery is not configured for this installation."
        />
        <Notice title="Use the host command">
          On this machine, run <InlineCode>tester reset-password you@company.com</InlineCode>. The
          command prints a single-use link that opens the new-password screen.
        </Notice>
        <PrimaryLink href="/sign-in">Return to sign in</PrimaryLink>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <PageIntro
        eyebrow={recovery}
        title="Reset your password"
        description="Enter the work email associated with your tester account."
      />
      <AuthForm
        onSubmit={(event) => {
          event.preventDefault();
          const body = formDataRecord(event.currentTarget);
          setPending(true);
          setFormMessage(null);
          void post("/api/auth/password-reset", { email: body.email })
            .then(async () => {
              await navigate({ to: "/reset-password/sent" });
            })
            .catch((error: unknown) => {
              setFormMessage(apiErrorState(error).formMessage);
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
        <PrimaryAction isDisabled={pending || emailReset === null}>
          {pending ? "Sending…" : "Send recovery instructions"}
        </PrimaryAction>
      </AuthForm>
      <Note>If the address belongs to an account, we’ll send a single-use recovery link.</Note>
      <TextAction href="/sign-in">Back to sign in</TextAction>
    </AuthLayout>
  );
}

export function ResetSentScreen() {
  return (
    <AuthLayout>
      <PageIntro
        eyebrow={recovery}
        title="Check your inbox"
        description="If the address belongs to an active account, instructions have been sent."
      />
      <Notice title="Account privacy protected">
        This message does not disclose whether an account exists. The link expires and works once.
      </Notice>
      <PrimaryLink href="/sign-in">Return to sign in</PrimaryLink>
    </AuthLayout>
  );
}

export function ChooseNewPasswordScreen() {
  const navigate = useNavigate();
  const [token, setToken] = useState("");
  const [pending, setPending] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string | string[]>>({});

  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, "");
    const params = new URLSearchParams(hash);
    setToken(params.get("token") ?? "");
  }, []);

  return (
    <AuthLayout>
      <PageIntro
        eyebrow="Single-use recovery link"
        title="Choose a new password"
        description="Use a long, unique password. You can use a password manager."
      />
      <AuthForm
        validationErrors={validationErrors}
        onSubmit={(event) => {
          event.preventDefault();
          const body = formDataRecord(event.currentTarget);
          if (!token) {
            setFormMessage("This recovery link is missing its token.");
            return;
          }
          setPending(true);
          setFormMessage(null);
          setValidationErrors({});
          void post("/api/auth/password-reset/confirm", {
            token,
            password: body.password,
            passwordConfirmation: body.passwordConfirmation,
          })
            .then(async () => {
              await navigate({ to: "/reset-password/done" });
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
        <NewPasswordFields
          label="New password"
          confirmationLabel="Confirm new password"
          description={`At least ${minimumPasswordLength} characters. Checked against the bundled compromised-password list.`}
        />
        <PrimaryAction isDisabled={pending}>
          {pending ? "Updating…" : "Set new password"}
        </PrimaryAction>
      </AuthForm>
    </AuthLayout>
  );
}

export function PasswordUpdatedScreen() {
  return (
    <AuthLayout>
      <PageIntro
        eyebrow={recovery}
        title="Password updated"
        description="Your password has been changed and existing sessions have been revoked."
      />
      <PrimaryLink href="/sign-in">Return to sign in</PrimaryLink>
    </AuthLayout>
  );
}
