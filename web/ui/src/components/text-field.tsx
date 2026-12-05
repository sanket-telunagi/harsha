import { type FieldProps, FieldShell } from "./field";

export interface TextFieldProps extends FieldProps {
  type?: "text" | "email" | "url" | "search";
  autoCapitalize?: "none" | "words" | "characters";
}

export function TextField(props: TextFieldProps) {
  return <FieldShell {...props} />;
}
