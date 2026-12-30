import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import type * as React from "react";
import { cn } from "@/lib/utils";

export const UiSdkTabs = BaseTabs.Root;
export const UiSdkTabsIndicator = BaseTabs.Indicator;
export const UiSdkTabsList = BaseTabs.List;
export const UiSdkTabsPanel = BaseTabs.Panel;
export const UiSdkTabsTab = BaseTabs.Tab;

export function UiSdkTabsTabIcon({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) {
  return <span aria-hidden="true" className={cn("inline-flex shrink-0", className)} {...props} />;
}
