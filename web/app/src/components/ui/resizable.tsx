import * as ResizablePrimitive from "react-resizable-panels";

import { cn } from "@/lib/utils";

function ResizablePanelGroup({ className, ...props }: ResizablePrimitive.GroupProps) {
  return (
    <ResizablePrimitive.Group
      data-slot="resizable-panel-group"
      className={cn(
        "flex h-full min-h-0 w-full aria-[orientation=vertical]:flex-col data-[orientation=vertical]:flex-col data-[panel-group-direction=vertical]:flex-col",
        className,
      )}
      {...props}
    />
  );
}

function ResizablePanel({ ...props }: ResizablePrimitive.PanelProps) {
  return <ResizablePrimitive.Panel data-slot="resizable-panel" {...props} />;
}

function ResizableHandle({
  withHandle,
  className,
  ...props
}: ResizablePrimitive.SeparatorProps & {
  withHandle?: boolean;
}) {
  return (
    <ResizablePrimitive.Separator
      data-slot="resizable-handle"
      className={cn(
        "group relative z-10 flex w-px shrink-0 items-center justify-center bg-line/70 transition-colors",
        "after:absolute after:inset-y-0 after:left-1/2 after:w-12 after:-translate-x-1/2 hover:bg-line-focus/40 hover:after:w-16",
        "active:bg-line-focus data-[separator=hover]:bg-line-focus/40 data-[separator=active]:bg-line-focus",
        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-line-focus focus-visible:ring-offset-1",
        "aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[panel-group-direction=vertical]:h-px data-[panel-group-direction=vertical]:w-full",
        "aria-[orientation=horizontal]:after:left-0 aria-[orientation=horizontal]:after:top-1/2 aria-[orientation=horizontal]:after:h-12 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2 data-[orientation=horizontal]:after:left-0 data-[orientation=horizontal]:after:top-1/2 data-[orientation=horizontal]:after:h-12 data-[orientation=horizontal]:after:w-full data-[orientation=horizontal]:after:translate-x-0 data-[orientation=horizontal]:after:-translate-y-1/2 data-[panel-group-direction=vertical]:after:left-0 data-[panel-group-direction=vertical]:after:top-1/2 data-[panel-group-direction=vertical]:after:h-12 data-[panel-group-direction=vertical]:after:w-full data-[panel-group-direction=vertical]:after:translate-x-0 data-[panel-group-direction=vertical]:after:-translate-y-1/2",
        "aria-[orientation=vertical]:cursor-col-resize aria-[orientation=horizontal]:cursor-row-resize",
        "[&[aria-orientation=horizontal]>div]:h-[2px] [&[aria-orientation=horizontal]>div]:w-28 [&[aria-orientation=vertical]>div]:h-28 [&[aria-orientation=vertical]>div]:w-[2px]",
        className,
      )}
      {...props}
    >
      {withHandle ? (
        <div className="pointer-events-none z-10 rounded-full bg-secondary/50 transition-colors group-hover:bg-primary/60 group-data-[separator=hover]:bg-primary/60 group-data-[separator=active]:bg-primary" />
      ) : null}
    </ResizablePrimitive.Separator>
  );
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup };
