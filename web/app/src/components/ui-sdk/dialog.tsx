import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import type React from "react";

export interface UiSdkModalProps {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  isMaximized?: boolean;
  className?: string;
  modalTestId?: string;
}

export function UiSdkModal({
  open,
  onOpenChange,
  title,
  description,
  children,
  isMaximized = false,
  className = "",
  modalTestId,
}: UiSdkModalProps) {
  if (!open) return null;

  if (typeof window === "undefined") {
    return (
      <div
        data-slot="dialog-portal"
        className="fixed inset-0 z-50 flex items-center justify-center"
      >
        <div
          data-slot="dialog-backdrop"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] animate-in fade-in duration-150"
        />
        <div
          data-slot="dialog-content"
          role="dialog"
          aria-modal="true"
          data-open=""
          data-testid={modalTestId}
          className={`fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-popover border border-line shadow-2xl rounded-xl flex flex-col overflow-hidden transition-[opacity,transform] duration-150 outline-none ${
            isMaximized ? "w-[98vw] h-[96vh]" : "w-full max-w-6xl h-[88vh]"
          } ${className}`}
        >
          {title && <span className="sr-only">{title}</span>}
          {description && <span className="sr-only">{description}</span>}
          {children}
        </div>
      </div>
    );
  }

  return (
    <BaseDialog.Root open={open} onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] transition-opacity duration-150 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0" />
        <BaseDialog.Popup
          data-testid={modalTestId}
          className={`fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-popover border border-line shadow-2xl rounded-xl flex flex-col overflow-hidden transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] data-[starting-style]:opacity-0 data-[starting-style]:scale-95 data-[ending-style]:opacity-0 data-[ending-style]:scale-95 outline-none ${
            isMaximized ? "w-[98vw] h-[96vh]" : "w-full max-w-6xl h-[88vh]"
          } ${className}`}
        >
          {title && <BaseDialog.Title className="sr-only">{title}</BaseDialog.Title>}
          {description && (
            <BaseDialog.Description className="sr-only">{description}</BaseDialog.Description>
          )}
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export const Dialog = BaseDialog.Root;
export const DialogBackdrop = BaseDialog.Backdrop;
export const DialogClose = BaseDialog.Close;
export const DialogContent = BaseDialog.Popup;
export const DialogDescription = BaseDialog.Description;
export const DialogTitle = BaseDialog.Title;
export const DialogTrigger = BaseDialog.Trigger;
