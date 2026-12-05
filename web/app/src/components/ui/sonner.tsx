import type React from "react";
import { Toaster as SonnerToaster, toast } from "sonner";
import { Button } from "@/components/ui/button";

export type ToasterProps = React.ComponentProps<typeof SonnerToaster>;

export function Toaster({ ...props }: ToasterProps) {
  return (
    <SonnerToaster
      className="toaster group"
      richColors
      closeButton
      position="bottom-right"
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-card group-[.toaster]:text-card-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg group-[.toaster]:rounded-xl font-sans text-xs",
          description: "group-[.toast]:text-muted-foreground text-[11px]",
          actionButton:
            "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground text-xs font-semibold rounded-md",
          cancelButton:
            "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground text-xs font-semibold rounded-md",
        },
      }}
      {...props}
    />
  );
}

export function SonnerTypes() {
  return (
    <div className="flex flex-wrap gap-8">
      <Button variant="outline" size="sm" onClick={() => toast("Event has been created")}>
        Default
      </Button>
      <Button variant="outline" size="sm" onClick={() => toast.success("Event has been created")}>
        Success
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={() => toast.info("Be at the area 10 minutes before the event time")}
      >
        Info
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={() => toast.warning("Event start time cannot be earlier than 8am")}
      >
        Warning
      </Button>
      <Button variant="outline" size="sm" onClick={() => toast.error("Event has not been created")}>
        Error
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          toast.promise<{ name: string }>(
            () => new Promise((resolve) => setTimeout(() => resolve({ name: "Event" }), 2000)),
            {
              loading: "Loading...",
              success: (data) => `${data.name} has been created`,
              error: "Error",
            },
          );
        }}
      >
        Promise
      </Button>
    </div>
  );
}

export { toast };
export default Toaster;
