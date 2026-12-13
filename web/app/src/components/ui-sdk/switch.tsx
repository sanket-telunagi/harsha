import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import type * as React from "react";
import { cn } from "@/lib/utils";

export interface UiSdkSwitchProps
  extends Omit<
    React.ComponentPropsWithoutRef<typeof Switch>,
    "children"
  > {
  className?: string;
  thumbClassName?: string;
}

/**
 * Accessible toggle switch powered by Vercel Labs UI SDK (@ui-sdk/react/switch).
 */
export function UiSdkSwitch({
  className,
  thumbClassName,
  ...props
}: UiSdkSwitchProps) {
  return (
    <Switch
      className={cn(
        "relative inline-flex h-16 w-28 shrink-0 items-center rounded-full p-2 transition-colors duration-150 cursor-pointer outline-none",
        "bg-zinc-300 dark:bg-zinc-600 data-[checked]:bg-[#2383e2]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2383e2]",
        "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45",
        className,
      )}
      {...props}
    >
      <SwitchThumb
        className={cn(
          "pointer-events-none block size-12 rounded-full bg-white shadow-xs transition-transform duration-150",
          "translate-x-0 data-[checked]:translate-x-12",
          thumbClassName,
        )}
      />
    </Switch>
  );
}
