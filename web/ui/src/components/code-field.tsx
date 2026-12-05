import { type FieldProps, FieldShell } from "./field";

export type CodeFieldProps = Omit<FieldProps, "type" | "inputMode" | "autoComplete" | "maxLength">;

export function CodeField(props: CodeFieldProps) {
  return (
    <FieldShell
      placeholder="000 000"
      {...props}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={7}
      pattern="[0-9]{3} ?[0-9]{3}"
      tabular
    />
  );
}
