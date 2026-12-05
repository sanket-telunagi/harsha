import type { ReactNode } from "react";
import {
  TextField as AriaTextField,
  type TextFieldProps as AriaTextFieldProps,
  FieldError,
  Input,
  Label,
  Text,
} from "react-aria-components";

export interface FieldProps extends Omit<AriaTextFieldProps, "className" | "style" | "children"> {
  label: string;
  description?: ReactNode;
  placeholder?: string;
}

interface FieldShellProps extends FieldProps {
  trailing?: ReactNode;
  tabular?: boolean;
  autoCapitalize?: "none" | "words" | "characters";
}

const frame = [
  "flex h-48 items-center rounded-xl border bg-field/90 transition-all shadow-2xs",
  "border-line/80 focus-within:border-line-focus focus-within:bg-field",
  "group-data-invalid:border-line-error group-data-invalid:focus-within:border-line-error",
  "ring-inset ring-line-focus/20 focus-within:ring-2 group-data-invalid:ring-line-error/20",
  "group-data-disabled:bg-field-disabled",
].join(" ");

const input = [
  "h-full min-w-0 flex-1 rounded-xl bg-transparent px-16 text-body text-primary outline-none",
  "placeholder:text-placeholder group-data-disabled:cursor-not-allowed group-data-disabled:text-disabled",
].join(" ");

export function FieldShell({
  label,
  description,
  placeholder,
  trailing,
  tabular = false,
  autoCapitalize = "none",
  ...props
}: FieldShellProps) {
  return (
    <AriaTextField {...props} className="group flex flex-col gap-8">
      <Label className="text-label text-primary group-data-disabled:text-disabled group-data-invalid:text-error">
        {label}
      </Label>
      <div className={frame}>
        <Input
          placeholder={placeholder}
          spellCheck={false}
          autoCapitalize={autoCapitalize}
          className={tabular ? `${input} tabular-nums` : input}
        />
        {trailing}
      </div>
      {description && (
        <Text slot="description" className="text-caption text-secondary group-data-invalid:hidden">
          {description}
        </Text>
      )}
      <FieldError className="text-caption text-error" />
    </AriaTextField>
  );
}
