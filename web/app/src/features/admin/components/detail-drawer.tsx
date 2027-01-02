import type { ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

export interface DetailDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
  children: ReactNode;
}

export function DetailDrawer({
  open,
  onOpenChange,
  title,
  description,
  footer,
  widthClass = "w-full sm:max-w-[540px]",
  children,
}: DetailDrawerProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className={cn(
          "flex flex-col gap-0 bg-field p-0 border-l border-line",
          widthClass,
        )}
      >
        <SheetHeader className="border-b border-line px-20 py-16 pr-44">
          <SheetTitle className="text-body font-semibold text-primary">{title}</SheetTitle>
          {description && (
            <SheetDescription className="text-caption text-secondary">
              {description}
            </SheetDescription>
          )}
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-20 py-16">{children}</div>
        {footer && (
          <SheetFooter className="border-t border-line bg-subtle/40 px-20 py-12">
            {footer}
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
