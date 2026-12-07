import {
  Autocomplete,
  AutocompleteArrow,
  AutocompleteClear,
  AutocompleteContent,
  type AutocompleteContentProps,
  AutocompleteEmpty,
  AutocompleteGroup,
  AutocompleteGroupLabel,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteItemIcon,
  type AutocompleteItemProps,
  AutocompleteItemText,
  AutocompleteLabel,
  AutocompleteList,
  type AutocompleteProps,
  AutocompleteSeparator,
  AutocompleteStatus,
  AutocompleteTrigger,
  createAutocompleteController,
} from "@ui-sdk/react/autocomplete";
import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Accessible Autocomplete powered by Vercel Labs UI SDK (@ui-sdk/react/autocomplete).
 * Uses native top-layer popovers so suggestions inside overflow-hidden panels
 * never clip or collapse in narrow split layouts.
 */
export function UiSdkAutocomplete(props: AutocompleteProps) {
  return <Autocomplete {...props} />;
}

export function UiSdkAutocompleteInput({
  className,
  ...props
}: Omit<
  React.ComponentProps<typeof AutocompleteInput>,
  "value" | "defaultValue" | "children" | "readOnly" | "className"
> & { className?: string }) {
  return <AutocompleteInput className={className} {...props} />;
}

export function UiSdkAutocompleteTrigger({
  className,
  ...props
}: Omit<React.ComponentProps<typeof AutocompleteTrigger>, "className"> & { className?: string }) {
  return (
    <AutocompleteTrigger
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-control text-secondary outline-none transition-colors hover:bg-subtle hover:text-primary disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}

export function UiSdkAutocompleteClear({
  className,
  ...props
}: Omit<React.ComponentProps<typeof AutocompleteClear>, "className"> & { className?: string }) {
  return (
    <AutocompleteClear
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-control text-secondary outline-none transition-colors hover:bg-subtle hover:text-primary disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}

export interface UiSdkAutocompleteContentProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children">,
    Pick<
      AutocompleteContentProps,
      | "side"
      | "align"
      | "sideOffset"
      | "alignOffset"
      | "collisionPadding"
      | "arrowPadding"
      | "anchor"
      | "keepMounted"
      | "container"
    > {
  children?: React.ComponentProps<typeof AutocompleteContent>["children"];
}

export function UiSdkAutocompleteContent({
  className,
  align = "start",
  side = "bottom",
  sideOffset = 6,
  collisionPadding = 8,
  children,
  ...props
}: UiSdkAutocompleteContentProps) {
  return (
    <AutocompleteContent
      align={align}
      side={side}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "m-0 z-[99999] flex flex-col overflow-hidden rounded-xl border border-line bg-canvas text-primary shadow-xl ring-1 ring-black/8 outline-none dark:ring-white/10",
        "min-w-[min(calc(100vw-24px),320px)] w-[max(var(--anchor-width,320px),320px)] max-w-[min(calc(100vw-24px),640px)]",
        "max-h-[min(var(--available-height,360px),360px)]",
        className,
      )}
      {...props}
    >
      {children}
    </AutocompleteContent>
  );
}

export function UiSdkAutocompleteList({
  className,
  ...props
}: Omit<React.ComponentProps<typeof AutocompleteList>, "className"> & { className?: string }) {
  return (
    <AutocompleteList
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden p-6 [scrollbar-width:thin]",
        className,
      )}
      {...props}
    />
  );
}

export function UiSdkAutocompleteGroup({
  className,
  ...props
}: Omit<React.ComponentProps<typeof AutocompleteGroup>, "className"> & { className?: string }) {
  return <AutocompleteGroup className={cn("flex flex-col gap-2", className)} {...props} />;
}

export function UiSdkAutocompleteGroupLabel({
  className,
  ...props
}: Omit<React.ComponentProps<typeof AutocompleteGroupLabel>, "className"> & {
  className?: string;
}) {
  return (
    <AutocompleteGroupLabel
      className={cn(
        "flex items-center justify-between gap-8 px-8 py-4 text-[10.5px] font-semibold uppercase tracking-wider text-secondary",
        className,
      )}
      {...props}
    />
  );
}

export interface UiSdkAutocompleteItemProps
  extends Omit<React.ComponentProps<typeof AutocompleteItem>, "value" | "className">,
    Pick<AutocompleteItemProps, "value" | "label" | "keywords" | "disabled" | "index"> {
  className?: string;
}

export function UiSdkAutocompleteItem({ className, ...props }: UiSdkAutocompleteItemProps) {
  return (
    <AutocompleteItem
      className={cn(
        "group/item flex w-full min-w-0 cursor-pointer select-none items-center gap-8 overflow-hidden rounded-lg px-8 py-6 text-left text-[12px] outline-none transition-colors",
        "text-primary hover:bg-subtle/80 data-[highlighted]:bg-action/10 data-[highlighted]:text-primary",
        "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export function UiSdkAutocompleteItemText({
  className,
  ...props
}: Omit<React.ComponentProps<typeof AutocompleteItemText>, "className"> & { className?: string }) {
  return (
    <AutocompleteItemText
      className={cn(
        "[&_mark]:rounded-[2px] [&_mark]:bg-action/15 [&_mark]:px-1 [&_mark]:font-semibold [&_mark]:text-action",
        className,
      )}
      {...props}
    />
  );
}

export function UiSdkAutocompleteSeparator({
  className,
  ...props
}: Omit<React.ComponentProps<typeof AutocompleteSeparator>, "className"> & {
  className?: string;
}) {
  return <AutocompleteSeparator className={cn("my-4 h-px bg-line/80", className)} {...props} />;
}

export function UiSdkAutocompleteEmpty({
  className,
  ...props
}: Omit<React.ComponentProps<typeof AutocompleteEmpty>, "className"> & { className?: string }) {
  return (
    <AutocompleteEmpty
      className={cn("px-12 py-16 text-center text-caption text-secondary", className)}
      {...props}
    />
  );
}

export {
  AutocompleteArrow as UiSdkAutocompleteArrow,
  AutocompleteItemIcon as UiSdkAutocompleteItemIcon,
  AutocompleteLabel as UiSdkAutocompleteLabel,
  AutocompleteStatus as UiSdkAutocompleteStatus,
  createAutocompleteController,
};
