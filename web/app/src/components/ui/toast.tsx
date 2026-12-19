"use client";

import type * as React from "react";
import { toast as sonnerToast } from "sonner";
import { Button } from "@/components/ui/button";

export { Toaster } from "./toaster";

export type ToastVariant = "default" | "success" | "destructive" | "warning" | "info";
export type ToastType = "default" | "success" | "info" | "warning" | "error" | "loading";
export type ToastPriority = "high" | "normal" | "low";

export interface ToastActionProps {
  children?: React.ReactNode;
  onClick?: () => void;
  className?: string;
  altText?: string;
}

export interface ToastAddOptions {
  id?: string;
  title?: React.ReactNode;
  description?: React.ReactNode;
  type?: ToastType;
  priority?: ToastPriority;
  duration?: number;
  actionProps?: ToastActionProps;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export interface ToastItem {
  id: string;
  title?: React.ReactNode;
  description?: React.ReactNode;
  variant?: ToastVariant;
  type?: ToastType;
  priority?: ToastPriority;
  duration?: number;
  actionProps?: ToastActionProps;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export function dismissToast(id: string) {
  sonnerToast.dismiss(id);
}

export function toast(
  titleOrOptions: string | Omit<ToastItem, "id">,
  maybeOptions?: Partial<Omit<ToastItem, "id">>,
): string {
  const options =
    typeof titleOrOptions === "string"
      ? { title: titleOrOptions, ...maybeOptions }
      : titleOrOptions;
  const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const titleText = options.title ? String(options.title) : undefined;
  const descText = options.description ? String(options.description) : undefined;

  sonnerToast(titleText || descText || "", {
    id,
    description: titleText && descText ? descText : undefined,
    duration: options.duration ?? 4000,
  });

  return id;
}

toast.add = (options: ToastAddOptions): string => {
  const id = options.id ?? `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const defaultDuration = options.priority === "high" ? 6000 : 4000;
  const titleText = options.title ? String(options.title) : undefined;
  const descText = options.description ? String(options.description) : undefined;

  const action =
    options.action ??
    (options.actionProps?.children
      ? {
          label:
            typeof options.actionProps.children === "string"
              ? options.actionProps.children
              : "Action",
          onClick: options.actionProps.onClick ?? (() => {}),
        }
      : undefined);

  const sonnerOpts = {
    id,
    description: descText,
    duration: options.duration ?? defaultDuration,
    action: action
      ? {
          label: action.label,
          onClick: action.onClick,
        }
      : undefined,
  };

  if (options.type === "loading") {
    sonnerToast.loading(titleText || "Processing...", {
      ...sonnerOpts,
      duration: options.duration ?? Number.POSITIVE_INFINITY,
    });
  } else if (options.type === "success") {
    sonnerToast.success(titleText || "Success", sonnerOpts);
  } else if (options.type === "error") {
    sonnerToast.error(titleText || "Error", sonnerOpts);
  } else if (options.type === "warning") {
    sonnerToast.warning(titleText || "Warning", sonnerOpts);
  } else if (options.type === "info") {
    sonnerToast.info(titleText || "Info", sonnerOpts);
  } else {
    sonnerToast(titleText || descText || "", sonnerOpts);
  }

  return id;
};

toast.close = dismissToast;
toast.dismiss = dismissToast;

toast.loading = (
  title: React.ReactNode,
  description?: React.ReactNode,
  options?: Pick<ToastAddOptions, "id" | "duration">,
) =>
  toast.add({
    type: "loading",
    title,
    description,
    id: options?.id,
    duration: options?.duration ?? Number.POSITIVE_INFINITY,
  });

toast.success = (
  title: React.ReactNode,
  description?: React.ReactNode,
  options?: Pick<ToastAddOptions, "id" | "duration">,
) => toast.add({ type: "success", title, description, ...options });

toast.error = (
  title: React.ReactNode,
  description?: React.ReactNode,
  options?: Pick<ToastAddOptions, "id" | "duration">,
) => toast.add({ type: "error", title, description, priority: "high", ...options });

toast.warning = (title: React.ReactNode, description?: React.ReactNode) =>
  toast.add({ type: "warning", title, description });

toast.info = (title: React.ReactNode, description?: React.ReactNode) =>
  toast.add({ type: "info", title, description });

export function useToast() {
  return {
    toasts: [] as ToastItem[],
    dismiss: dismissToast,
    clear: () => sonnerToast.dismiss(),
  };
}

export function ToastCard({
  item,
  onDismiss,
}: {
  item: ToastItem;
  onDismiss: (id: string) => void;
}) {
  return null;
}

export function ToastTypes() {
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        onClick={() => toast.add({ description: "Event has been created." })}
      >
        Default
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          toast.add({
            type: "success",
            description: "Event has been created.",
          })
        }
      >
        Success
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          toast.add({
            type: "info",
            description: "Arrive 10 minutes before the event.",
          })
        }
      >
        Info
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          toast.add({
            type: "warning",
            description: "The event cannot start before 8:00 AM.",
          })
        }
      >
        Warning
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          toast.add({
            type: "error",
            description: "The event could not be created.",
            priority: "high",
          })
        }
      >
        Error
      </Button>
    </div>
  );
}
