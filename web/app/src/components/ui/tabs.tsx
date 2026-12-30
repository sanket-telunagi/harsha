import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import * as React from "react";
import { cn } from "@/lib/utils";

export type TabsVariant = "default" | "line" | "folder";

const TabsListContext = React.createContext<{ variant: TabsVariant }>({ variant: "default" });

export interface TabsProps extends React.HTMLAttributes<HTMLDivElement> {
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  variant?: TabsVariant;
  children?: React.ReactNode;
}

export function Tabs({
  defaultValue = "",
  value,
  onValueChange,
  variant = "default",
  children,
  className,
  ...props
}: TabsProps) {
  return (
    <TabsListContext.Provider value={{ variant }}>
      <BaseTabs.Root
        defaultValue={value === undefined ? defaultValue : undefined}
        value={value}
        onValueChange={(next) => onValueChange?.(String(next))}
        className={cn("flex flex-col", className)}
        {...props}
      >
        {children}
      </BaseTabs.Root>
    </TabsListContext.Provider>
  );
}

export interface TabsListProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: TabsVariant;
}

export const TabsList = React.forwardRef<HTMLDivElement, TabsListProps>(
  ({ variant: listVariant, className, children, ...props }, ref) => {
    const parent = React.useContext(TabsListContext);
    const activeVariant = listVariant ?? parent.variant;

    const variantClass =
      activeVariant === "line"
        ? "flex h-36 items-center gap-16 border-b border-line bg-transparent p-0 text-secondary overflow-x-auto no-scrollbar"
        : activeVariant === "folder"
          ? "flex items-center gap-2 border-b border-line bg-subtle/60 px-6 pt-6 text-secondary overflow-x-auto no-scrollbar"
          : "inline-flex h-32 items-center justify-center rounded-md bg-subtle border border-line p-2 text-secondary gap-2";

    return (
      <TabsListContext.Provider value={{ variant: activeVariant }}>
        <BaseTabs.List ref={ref} className={cn("font-sans", variantClass, className)} {...props}>
          {children}
        </BaseTabs.List>
      </TabsListContext.Provider>
    );
  },
);
TabsList.displayName = "TabsList";

export interface TabsTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
}

export const TabsTrigger = React.forwardRef<HTMLButtonElement, TabsTriggerProps>(
  ({ value, children, className, disabled, ...props }, ref) => {
    const { variant } = React.useContext(TabsListContext);

    const variantClass =
      variant === "line"
        ? "relative inline-flex h-full shrink-0 items-center gap-6 border-b-2 border-transparent px-4 text-label font-medium text-secondary -mb-px hover:text-primary data-[active]:border-primary data-[active]:text-primary data-[active]:font-semibold"
        : variant === "folder"
          ? "relative inline-flex shrink-0 items-center gap-6 rounded-t-md border-t border-l border-r border-transparent px-10 py-5 text-label font-medium text-secondary -mb-px hover:bg-field/60 hover:text-primary data-[active]:border-line data-[active]:bg-field data-[active]:text-primary data-[active]:font-semibold data-[active]:z-10"
          : "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md px-10 py-4 text-label font-medium text-secondary hover:text-primary data-[active]:bg-field data-[active]:text-primary data-[active]:font-semibold data-[active]:shadow-xs";

    return (
      <BaseTabs.Tab
        ref={ref}
        value={value}
        disabled={disabled}
        className={cn(
          "cursor-pointer select-none font-sans outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-line-focus disabled:pointer-events-none disabled:opacity-50",
          variantClass,
          className,
        )}
        {...props}
      >
        {children}
      </BaseTabs.Tab>
    );
  },
);
TabsTrigger.displayName = "TabsTrigger";

export interface TabsContentProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
}

export const TabsContent = React.forwardRef<HTMLDivElement, TabsContentProps>(
  ({ value, className, children, ...props }, ref) => (
    <BaseTabs.Panel
      ref={ref}
      value={value}
      className={cn("focus-visible:outline-none font-sans", className)}
      {...props}
    >
      {children}
    </BaseTabs.Panel>
  ),
);
TabsContent.displayName = "TabsContent";
