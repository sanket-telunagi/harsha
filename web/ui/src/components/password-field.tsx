import { useState } from "react";
import { Button } from "react-aria-components";
import { type FieldProps, FieldShell } from "./field";

export interface PasswordFieldProps extends Omit<FieldProps, "type" | "placeholder"> {
  toggleVariant?: "text" | "icon";
}

function EyeGlyph() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      width="16"
      height="16"
      className="size-16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffGlyph() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      width="16"
      height="16"
      className="size-16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" x2="22" y1="2" y2="22" />
    </svg>
  );
}

export function PasswordField({ toggleVariant = "text", ...props }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const action = visible ? "Hide" : "Show";

  return (
    <FieldShell
      {...props}
      type={visible ? "text" : "password"}
      trailing={
        <Button
          aria-label={`${action} password`}
          onPress={() => setVisible((value) => !value)}
          className="flex h-full shrink-0 cursor-pointer items-center justify-center rounded-input px-16 text-label text-primary outline-none data-disabled:cursor-not-allowed data-disabled:text-disabled data-focus-visible:underline data-hovered:underline"
        >
          {toggleVariant === "icon" ? visible ? <EyeOffGlyph /> : <EyeGlyph /> : action}
        </Button>
      }
    />
  );
}
