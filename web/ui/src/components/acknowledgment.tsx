import type { ReactNode } from "react";
import { Checkbox, type CheckboxProps } from "react-aria-components";
import { CheckGlyph } from "./check-glyph";

export interface AcknowledgmentProps
  extends Omit<CheckboxProps, "className" | "style" | "children"> {
  children: ReactNode;
}

export function Acknowledgment({ children, ...props }: AcknowledgmentProps) {
  return (
    <Checkbox
      {...props}
      className="group flex min-h-22 cursor-pointer items-center gap-10 text-body-small text-secondary outline-none data-disabled:cursor-not-allowed data-disabled:text-disabled data-invalid:text-error"
    >
      {({ isSelected }) => (
        <>
          <span
            aria-hidden
            className="flex size-16 shrink-0 items-center justify-center rounded-mark border-mark border-primary text-primary group-data-invalid:border-line-error group-data-focus-visible:outline-2 group-data-focus-visible:outline-offset-2 group-data-focus-visible:outline-line-focus"
          >
            {isSelected && <CheckGlyph />}
          </span>
          {children}
        </>
      )}
    </Checkbox>
  );
}
