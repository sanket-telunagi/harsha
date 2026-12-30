import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";

export const primaryButton =
  "bg-action hover:bg-action-hover inline-flex h-36 items-center justify-center gap-6 rounded-md px-14 text-label font-medium text-on-action transition-colors focus-visible:outline-2 focus-visible:outline-line-focus disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";
export const secondaryButton =
  "bg-subtle hover:bg-line/60 inline-flex h-36 items-center justify-center gap-6 rounded-md border border-line px-14 text-label font-medium text-primary transition-colors focus-visible:outline-2 focus-visible:outline-line-focus disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer";
export const quietButton =
  "inline-flex h-32 items-center gap-6 rounded-md px-8 text-label text-secondary hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer";
export const dangerButton =
  "inline-flex h-36 items-center justify-center gap-6 rounded-md border border-line-error/30 bg-line-error/10 px-14 text-label text-line-error hover:bg-line-error/20 focus-visible:outline-2 focus-visible:outline-line-focus disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer";
export const fieldClass =
  "h-36 w-full rounded-md border border-line-strong bg-field px-12 text-body text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus/30 disabled:opacity-60";

export interface StudioDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  widthClass?: string;
  children: (close: () => void) => ReactNode;
}

export function StudioDialog({
  isOpen,
  onOpenChange,
  title,
  description,
  widthClass = "max-w-480",
  children,
}: StudioDialogProps) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="fixed inset-0 z-50 flex items-center justify-center bg-primary/35 px-16 py-24 backdrop-blur-[2px]"
    >
      <Modal className={`w-full ${widthClass} max-w-[calc(100vw-32px)] outline-none`}>
        <Dialog className="flex max-h-[calc(100vh-48px)] flex-col rounded-xl border border-line bg-popover p-20 shadow-2xl outline-none overflow-hidden">
          {({ close }) => (
            <>
              <div className="flex shrink-0 items-start justify-between gap-12">
                <div className="min-w-0">
                  <Heading slot="title" className="text-label-strong text-primary">
                    {title}
                  </Heading>
                  {description && <p className="mt-4 text-caption text-secondary">{description}</p>}
                </div>
                <Button
                  onPress={close}
                  className="inline-flex size-28 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
                  aria-label="Close dialog"
                >
                  <X aria-hidden="true" className="size-16" />
                </Button>
              </div>
              <div className="mt-16 min-h-0 flex-1 overflow-y-auto">{children(close)}</div>
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-caption text-error">
      {children}
    </p>
  );
}
