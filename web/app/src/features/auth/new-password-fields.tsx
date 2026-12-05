import { useState } from "react";
import { PasswordField } from "ui";

export const minimumPasswordLength = 12;

export interface NewPasswordFieldsProps {
  label: string;
  confirmationLabel: string;
  description: string;
}

export function NewPasswordFields({
  label,
  confirmationLabel,
  description,
}: NewPasswordFieldsProps) {
  const [password, setPassword] = useState("");

  return (
    <>
      <PasswordField
        name="password"
        label={label}
        description={description}
        autoComplete="new-password"
        minLength={minimumPasswordLength}
        value={password}
        onChange={setPassword}
        isRequired
      />
      <PasswordField
        name="passwordConfirmation"
        label={confirmationLabel}
        autoComplete="new-password"
        validate={(value) => (value === password ? null : "Passwords do not match.")}
        isRequired
      />
    </>
  );
}
