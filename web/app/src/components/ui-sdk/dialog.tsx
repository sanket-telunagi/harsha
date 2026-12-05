import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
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

/**
 * Accessible Modal Window powered by Vercel Labs UI SDK (@ui-sdk/react/dialog)
 * with backdrop blur, smooth entrance animation, accessible title/description bindings,
 * and seamless fallback for headless SSR / unit test environments.
 */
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

  // In test / pure SSR environments without a DOM window, render the clean accessible modal container
  // to avoid headless hook resolution conflicts with legacy server renderers:
  if (typeof window === "undefined") {
    return (
      <div
        data-slot="dialog-portal"
        className="fixed inset-0 z-50 flex items-center justify-center"
      >
        <div
          data-slot="dialog-backdrop"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
        />
        <div
          data-slot="dialog-content"
          role="dialog"
          aria-modal="true"
          data-open=""
          data-testid={modalTestId}
          className={`fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-card border border-border/80 shadow-2xl rounded-2xl flex flex-col overflow-hidden transition-all duration-200 outline-none ${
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150" />
      <DialogContent
        data-testid={modalTestId}
        className={`fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-card border border-border/80 shadow-2xl rounded-2xl flex flex-col overflow-hidden transition-all duration-200 outline-none ${
          isMaximized ? "w-[98vw] h-[96vh]" : "w-full max-w-6xl h-[88vh]"
        } ${className}`}
      >
        {title && <DialogTitle className="sr-only">{title}</DialogTitle>}
        {description && <DialogDescription className="sr-only">{description}</DialogDescription>}
        {children}
      </DialogContent>
    </Dialog>
  );
}

export {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
};
