import type { ReactNode } from "react";
import {
  FieldError,
  Radio,
  RadioGroup,
  type RadioGroupProps,
  type RadioProps,
} from "react-aria-components";

export interface TeamOptionGroupProps
  extends Omit<RadioGroupProps, "className" | "style" | "children" | "orientation"> {
  children: ReactNode;
}

export function TeamOptionGroup({ children, ...props }: TeamOptionGroupProps) {
  return (
    <RadioGroup {...props} className="flex flex-col gap-15">
      {children}
      <FieldError className="text-caption text-error" />
    </RadioGroup>
  );
}

export interface TeamOptionProps extends Omit<RadioProps, "className" | "style" | "children"> {
  title: string;
  description?: string;
}

export function TeamOption({ title, description, ...props }: TeamOptionProps) {
  return (
    <Radio
      {...props}
      className={[
        "group flex min-h-66 cursor-pointer items-center gap-12 rounded-control border border-line bg-field px-16 py-12",
        "outline-none motion-safe:transition-colors data-hovered:bg-subtle",
        "data-selected:border-line-selected data-selected:bg-subtle",
        "data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-focus-visible:outline-line-focus",
        "data-disabled:cursor-not-allowed data-disabled:bg-field-disabled",
      ].join(" ")}
    >
      <span
        aria-hidden
        className="flex size-16 shrink-0 items-center justify-center rounded-full border-mark border-primary group-data-disabled:border-disabled"
      >
        <span className="hidden size-8 rounded-full bg-primary group-data-selected:block" />
      </span>
      <span className="flex flex-col gap-3">
        <span className="text-label-strong text-primary group-data-disabled:text-disabled">
          {title}
        </span>
        {description && <span className="text-caption text-secondary">{description}</span>}
      </span>
    </Radio>
  );
}
