import type { ReactNode } from "react";
import {
  Acknowledgment,
  CodeField,
  CodeList,
  Notice,
  PasswordField,
  PrimaryAction,
  QrFrame,
  SetupSteps,
  TeamOption,
  TeamOptionGroup,
  TextAction,
  TextField,
  Wordmark,
} from "ui";
import { previewRecoveryCodes, previewTeams, setupSteps } from "@/features/auth";

const screens = [
  ["Sign in", "/sign-in"],
  ["Verify authenticator", "/sign-in/verify"],
  ["Use a recovery code", "/sign-in/recovery-code"],
  ["Choose a team", "/teams"],
  ["Team access pending", "/teams/pending"],
  ["Create the first team", "/teams/new"],
  ["Signed in", "/workspace"],
  ["Reset password", "/reset-password"],
  ["Check your inbox", "/reset-password/sent"],
  ["Choose a new password", "/reset-password/new"],
  ["Password updated", "/reset-password/done"],
  ["Setup token", "/setup"],
  ["Setup administrator", "/setup/administrator"],
  ["Setup authenticator", "/setup/authenticator"],
  ["Setup recovery codes", "/setup/recovery-codes"],
  ["Setup complete", "/setup/complete"],
] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-24 border-t border-line pt-32">
      <h2 className="text-label-strong text-primary">{title}</h2>
      <div className="grid gap-32 md:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

function State({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex w-full max-w-440 flex-col gap-12">
      <p className="text-caption text-secondary">{name}</p>
      {children}
    </div>
  );
}

export function DesignGallery() {
  return (
    <div className="flex min-h-dvh flex-col gap-48 px-(--layout-page-x) py-28">
      <title>Design system · harsha</title>
      <header className="flex h-40 items-center justify-between">
        <Wordmark />
        <p className="text-eyebrow text-secondary uppercase">Design system / Local reference</p>
      </header>

      <Section title="Field">
        <State name="Default">
          <TextField label="Work email" placeholder="you@company.com" />
        </State>
        <State name="Error">
          <TextField
            label="Work email"
            placeholder="you@company.com"
            isInvalid
            validate={() => "Enter a work email address."}
            defaultValue="not-an-email"
          />
        </State>
        <State name="Disabled">
          <TextField label="Work email" placeholder="you@company.com" isDisabled />
        </State>
        <State name="Password">
          <PasswordField label="Password" description="At least 12 characters." />
        </State>
        <State name="Code">
          <CodeField label="Authentication code" />
        </State>
      </Section>

      <Section title="Primary action">
        <State name="Default">
          <PrimaryAction type="button">Continue</PrimaryAction>
        </State>
        <State name="Disabled">
          <PrimaryAction type="button" isDisabled>
            Continue
          </PrimaryAction>
        </State>
        <State name="Pending">
          <PrimaryAction type="button" isPending>
            Continue
          </PrimaryAction>
        </State>
      </Section>

      <Section title="Selection">
        <State name="Team option">
          <TeamOptionGroup aria-label="Teams" defaultValue={previewTeams[0]?.id}>
            {previewTeams.map((team) => (
              <TeamOption
                key={team.id}
                value={team.id}
                title={team.name}
                description={team.description}
              />
            ))}
          </TeamOptionGroup>
        </State>
        <State name="Acknowledgment">
          <Acknowledgment>I understand</Acknowledgment>
          <Acknowledgment defaultSelected>I understand</Acknowledgment>
        </State>
      </Section>

      <Section title="Progress, notices, and text actions">
        <State name="Setup steps">
          <SetupSteps steps={setupSteps.slice(0, 2)} current={1} />
        </State>
        <State name="Notice">
          <Notice title="Account privacy protected">
            This message does not disclose whether an account exists.
          </Notice>
        </State>
        <State name="Text action">
          <TextAction href="/reset-password">Forgot password?</TextAction>
          <TextAction prompt="Lost your authenticator?" href="/sign-in/recovery-code">
            Use a recovery code
          </TextAction>
        </State>
        <State name="Setup material">
          <QrFrame label="Authenticator setup code" />
          <CodeList label="Recovery codes" codes={previewRecoveryCodes.slice(0, 4)} />
        </State>
      </Section>

      <Section title="Screens">
        {screens.map(([name, href]) => (
          <TextAction key={href} href={href}>
            {name}
          </TextAction>
        ))}
      </Section>
    </div>
  );
}
