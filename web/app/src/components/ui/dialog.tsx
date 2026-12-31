import { X } from "lucide-react";
import * as React from "react";
import {
  Dialog as AriaDialog,
  Heading as AriaHeading,
  Modal as AriaModal,
  ModalOverlay as AriaModalOverlay,
} from "react-aria-components";
import { cn } from "@/lib/utils";

interface DialogContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
}

const DialogContext = React.createContext<DialogContextValue | null>(null);
export const DialogPortalContainerContext = React.createContext<HTMLElement | null>(null);

export function useDialogPortalContainer(): HTMLElement | null {
  return React.useContext(DialogPortalContainerContext);
}

export interface DialogProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
}

export function Dialog({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  children,
}: DialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const isOpen = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );

  return (
    <DialogContext.Provider value={{ open: isOpen, setOpen }}>{children}</DialogContext.Provider>
  );
}

export function useDialog() {
  const ctx = React.useContext(DialogContext);
  if (!ctx) {
    throw new Error("Dialog components must be used within <Dialog>");
  }
  return ctx;
}

export function DialogTrigger({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { setOpen } = useDialog();
  return (
    <button type="button" onClick={() => setOpen(true)} className={className} {...props}>
      {children}
    </button>
  );
}

export interface DialogContentProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "role"> {
  role?: "dialog" | "alertdialog";
  widthClass?: string;
  hideClose?: boolean;
}

export function DialogContent({
  className,
  widthClass = "max-w-[640px]",
  hideClose = false,
  role,
  children,
  ...props
}: DialogContentProps) {
  const { open, setOpen } = useDialog();
  const [portalContainer, setPortalContainer] = React.useState<HTMLDivElement | null>(null);

  const normalizedWidth = widthClass
    .split(" ")
    .map((cls) => {
      const match = cls.match(/^max-w-(\d+)$/);
      return match ? `max-w-[${match[1]}px]` : cls;
    })
    .join(" ");

  // Extract explicit max-width value (e.g. max-w-[520px] -> 520px) so CSS cascade order never overrides it
  const maxWidthMatch = normalizedWidth.match(/max-w-\[([^\]]+)\]/);
  const resolvedMaxWidth = maxWidthMatch ? `min(${maxWidthMatch[1]}, calc(100vw - 32px))` : "calc(100vw - 32px)";

  return (
    <AriaModalOverlay
      isOpen={open}
      onOpenChange={setOpen}
      isDismissable
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-16 sm:p-24 backdrop-blur-[2px] animate-in fade-in-0 duration-150"
    >
      <DialogPortalContainerContext.Provider value={portalContainer}>
      <AriaModal
        style={{ maxWidth: resolvedMaxWidth }}
        className={cn(
          "w-full mx-auto my-auto flex items-center justify-center outline-none animate-in fade-in-0 duration-150",
          normalizedWidth,
        )}
      >
        <AriaDialog
          role={role}
          className={cn(
            "relative flex w-full max-h-[calc(100vh-48px)] flex-col rounded-xl border border-line bg-popover p-20 text-popover-foreground shadow-2xl outline-none overflow-hidden",
            className,
          )}
        >
          {!hideClose && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="absolute right-20 top-20 z-10 flex size-28 items-center justify-center rounded-md text-secondary transition-colors hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus cursor-pointer"
              aria-label="Close"
            >
              <X className="size-16" />
            </button>
          )}
          {children}
        </AriaDialog>
        <div ref={setPortalContainer} />
      </AriaModal>
      </DialogPortalContainerContext.Provider>
    </AriaModalOverlay>
  );
}

export function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col gap-6 pr-32 pb-16 border-b border-line/60 shrink-0", className)}
      {...props}
    />
  );
}

export function DialogTitle({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <AriaHeading
      slot="title"
      className={cn("text-lg font-semibold leading-none tracking-tight text-primary", className)}
      {...props}
    >
      {children}
    </AriaHeading>
  );
}

export function DialogDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-secondary leading-normal", className)} {...props} />;
}

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex items-center justify-end gap-12 pt-20 mt-12 border-t border-line/60 shrink-0",
        className,
      )}
      {...props}
    />
  );
}
