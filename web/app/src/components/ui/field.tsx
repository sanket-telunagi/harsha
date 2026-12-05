import * as React from "react";
import { cn } from "@/lib/utils";

export interface FieldGroupProps extends React.HTMLAttributes<HTMLDivElement> {}

export const FieldGroup = React.forwardRef<HTMLDivElement, FieldGroupProps>(
  ({ className, ...props }, ref) => {
    return (
      <div
        ref={ref}
        data-slot="field-group"
        className={cn("group/field-group flex w-full flex-col gap-20", className)}
        {...props}
      />
    );
  },
);
FieldGroup.displayName = "FieldGroup";

export interface FieldProps extends React.HTMLAttributes<HTMLDivElement> {
  orientation?: "vertical" | "horizontal" | "responsive";
  "data-invalid"?: boolean;
}

export const Field = React.forwardRef<HTMLDivElement, FieldProps>(
  ({ className, orientation = "vertical", "data-invalid": isInvalid, ...props }, ref) => {
    return (
      // biome-ignore lint/a11y/useSemanticElements: custom field group container
      <div
        ref={ref}
        role="group"
        data-slot="field"
        data-orientation={orientation}
        data-invalid={isInvalid ? "true" : "false"}
        className={cn(
          "group/field flex w-full gap-8 data-[invalid=true]:text-destructive",
          orientation === "vertical" && "flex-col",
          orientation === "horizontal" &&
            "flex-row items-center gap-16 [&>[data-slot=field-label]]:flex-auto has-[>[data-slot=field-content]]:items-start",
          orientation === "responsive" &&
            "flex-col sm:flex-row sm:items-center sm:justify-between sm:gap-16 [&>*]:w-full sm:[&>*]:w-auto sm:[&>[data-slot=field-label]]:flex-auto sm:has-[>[data-slot=field-content]]:items-start",
          className,
        )}
        {...props}
      />
    );
  },
);
Field.displayName = "Field";

export interface FieldContentProps extends React.HTMLAttributes<HTMLDivElement> {}

export const FieldContent = React.forwardRef<HTMLDivElement, FieldContentProps>(
  ({ className, ...props }, ref) => {
    return (
      <div
        ref={ref}
        data-slot="field-content"
        className={cn("group/field-content flex flex-1 flex-col gap-4 leading-normal", className)}
        {...props}
      />
    );
  },
);
FieldContent.displayName = "FieldContent";

export interface FieldLabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  required?: boolean;
}

export const FieldLabel = React.forwardRef<HTMLLabelElement, FieldLabelProps>(
  ({ className, required, children, ...props }, ref) => {
    return (
      // biome-ignore lint/a11y/noLabelWithoutControl: callers specify htmlFor or wrap controls
      <label
        ref={ref}
        data-slot="field-label"
        className={cn(
          "flex w-fit items-center gap-6 text-sm font-medium select-none leading-none text-primary",
          "group-data-[disabled=true]/field:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
          className,
        )}
        {...props}
      >
        {children}
        {required && <span className="text-[#b42318] font-semibold">*</span>}
      </label>
    );
  },
);
FieldLabel.displayName = "FieldLabel";

export interface FieldDescriptionProps extends React.HTMLAttributes<HTMLParagraphElement> {}

export const FieldDescription = React.forwardRef<HTMLParagraphElement, FieldDescriptionProps>(
  ({ className, ...props }, ref) => {
    return (
      <p
        ref={ref}
        data-slot="field-description"
        className={cn(
          "text-xs leading-normal font-normal text-secondary",
          "[&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
          className,
        )}
        {...props}
      />
    );
  },
);
FieldDescription.displayName = "FieldDescription";

export interface FieldErrorProps extends React.HTMLAttributes<HTMLParagraphElement> {
  errors?: Array<string | { message?: string } | undefined> | string | null;
}

export const FieldError = React.forwardRef<HTMLParagraphElement, FieldErrorProps>(
  ({ className, errors, children, ...props }, ref) => {
    if (!errors && !children) return null;

    let message: React.ReactNode = children;
    if (!message && errors) {
      if (typeof errors === "string") {
        message = errors;
      } else if (Array.isArray(errors)) {
        const first = errors.find(Boolean);
        message = typeof first === "object" ? first?.message : first;
      }
    }

    if (!message) return null;

    return (
      <p
        ref={ref}
        role="alert"
        data-slot="field-error"
        className={cn(
          "text-xs font-medium text-destructive mt-4 animate-in fade-in-0 duration-150",
          className,
        )}
        {...props}
      >
        {message}
      </p>
    );
  },
);
FieldError.displayName = "FieldError";
