import { X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { DialogPortalContainerContext } from "@/components/ui/dialog";
import {
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Select as ShadcnSelect,
} from "@/components/ui/select";
import type { AccessLevel, TunnelState } from "./api";

const inputClass =
  "w-full rounded-md border border-line bg-field px-10 text-body text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus disabled:opacity-60";

export function DialogShell({
  isOpen,
  onOpenChange,
  title,
  description,
  width = "max-w-520",
  children,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  width?: string;
  children: ReactNode;
}) {
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);

  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 dark:bg-black/75 px-16 py-24 backdrop-blur-sm"
    >
      <DialogPortalContainerContext.Provider value={portalContainer}>
        <Modal className={`max-h-full w-full overflow-y-auto outline-none ${width}`}>
          <Dialog className="rounded-xl border border-border bg-canvas p-24 shadow-2xl outline-none">
            {({ close }) => (
              <>
                <div className="flex items-start justify-between gap-16 border-b border-line/60 pb-16">
                  <div className="min-w-0">
                    <Heading
                      slot="title"
                      className="text-lg font-semibold leading-none tracking-tight text-primary"
                    >
                      {title}
                    </Heading>
                    {description && (
                      <p className="mt-6 text-sm text-secondary leading-normal">{description}</p>
                    )}
                  </div>
                  <Button
                    onPress={close}
                    aria-label="Close dialog"
                    className="inline-flex size-28 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus cursor-pointer"
                  >
                    <X aria-hidden="true" className="size-16" />
                  </Button>
                </div>
                <div className="mt-20">{children}</div>
              </>
            )}
          </Dialog>
          <div ref={setPortalContainer} />
        </Modal>
      </DialogPortalContainerContext.Provider>
    </ModalOverlay>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: groups label with custom non-native controls like Select
    <div role="group" className="flex flex-col gap-6">
      <span className="text-label text-primary">{label}</span>
      {children}
      {hint && !error && <span className="text-caption text-secondary">{hint}</span>}
      {error && <span className="text-caption text-error">{error}</span>}
    </div>
  );
}

export function TextInput({
  value,
  onChange,
  type = "text",
  ...rest
}: {
  value: string | number;
  onChange: (value: string) => void;
  type?: string;
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  autoComplete?: string;
}) {
  return (
    <input
      {...rest}
      type={type}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={`h-36 ${inputClass}`}
    />
  );
}

export function TextArea({
  value,
  onChange,
  rows = 4,
  mono = false,
  ...rest
}: {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  mono?: boolean;
  placeholder?: string;
  required?: boolean;
  maxLength?: number;
}) {
  return (
    <textarea
      {...rest}
      rows={rows}
      value={value}
      spellCheck={false}
      onChange={(event) => onChange(event.target.value)}
      className={`py-8 ${inputClass} ${mono ? "font-mono text-caption" : ""}`}
    />
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  disabled,
  placeholder,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  return (
    <ShadcnSelect
      items={options}
      value={value}
      onValueChange={(val) => onChange(val as T)}
      disabled={disabled}
      className={className ?? "w-full"}
    >
      <SelectTrigger className="w-full">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className="w-full">
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </ShadcnSelect>
  );
}

export function Checkbox({
  checked,
  onChange,
  children,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-start gap-8 text-body text-primary">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-3 size-14 accent-[var(--color-action,#111)]"
      />
      <span className="min-w-0">{children}</span>
    </label>
  );
}

type ActionTone = "primary" | "secondary" | "danger" | "ghost";

const toneClass: Record<ActionTone, string> = {
  primary:
    "bg-action text-on-action hover:bg-action-hover disabled:bg-action-disabled disabled:text-on-action-disabled",
  secondary: "border border-line bg-canvas text-primary hover:bg-subtle disabled:opacity-60",
  danger: "border border-[#B42318]/40 text-[#B42318] hover:bg-[#B42318]/5 disabled:opacity-60",
  ghost: "text-secondary hover:bg-subtle hover:text-primary disabled:opacity-60",
};

export function Action({
  tone = "secondary",
  onPress,
  disabled,
  type = "button",
  children,
  small = false,
}: {
  tone?: ActionTone;
  onPress?: () => void;
  disabled?: boolean;
  type?: "button" | "submit";
  children: ReactNode;
  small?: boolean;
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onPress}
      className={`inline-flex shrink-0 items-center justify-center gap-6 rounded-control px-12 text-label outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus disabled:cursor-not-allowed ${
        small ? "h-28 px-8 text-caption" : "h-36"
      } ${toneClass[tone]}`}
    >
      {children}
    </button>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "warn" | "bad" | "info";
}) {
  const tones = {
    neutral: "bg-subtle text-secondary",
    good: "bg-[#10b981]/12 text-[#047857]",
    warn: "bg-[#f59e0b]/15 text-[#92400e]",
    bad: "bg-[#B42318]/10 text-[#B42318]",
    info: "bg-[#3b82f6]/12 text-[#1d4ed8]",
  } as const;
  return (
    <span
      className={`inline-flex items-center rounded px-6 py-2 text-eyebrow uppercase ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

const STATE_TONE: Record<TunnelState, "neutral" | "good" | "warn" | "bad" | "info"> = {
  disabled: "neutral",
  idle: "neutral",
  connecting: "info",
  ready: "good",
  reconnecting: "warn",
  failed: "bad",
};

export function StateBadge({ state }: { state: TunnelState }) {
  return <Badge tone={STATE_TONE[state]}>{state}</Badge>;
}

export function AccessBadge({ access }: { access: AccessLevel }) {
  return <Badge tone={access === "write" ? "warn" : "info"}>{access}</Badge>;
}

export function ErrorLine({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-caption text-error">
      {children}
    </p>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-control border border-dashed border-line bg-subtle/40 px-16 py-40 text-center">
      <p className="text-body font-medium text-primary">{title}</p>
      {children && <div className="mt-4 max-w-420 text-caption text-secondary">{children}</div>}
    </div>
  );
}

export const ACCESS_OPTIONS: { value: AccessLevel; label: string }[] = [
  { value: "read", label: "Read" },
  { value: "write", label: "Write" },
];

export function accessOptions(levels: AccessLevel[]) {
  return ACCESS_OPTIONS.filter((option) => levels.includes(option.value));
}
