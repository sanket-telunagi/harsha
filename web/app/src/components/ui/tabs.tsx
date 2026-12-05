import * as React from "react";
import { cn } from "@/lib/utils";

export type TabsVariant = "default" | "line" | "folder";

interface TabsContextValue {
  value: string;
  onValueChange: (val: string) => void;
  variant: TabsVariant;
}

const TabsContext = React.createContext<TabsContextValue | null>(null);

function useTabs() {
  const context = React.useContext(TabsContext);
  if (!context) {
    throw new Error("Tabs components must be used within a <Tabs>");
  }
  return context;
}

export interface TabsProps extends React.HTMLAttributes<HTMLDivElement> {
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  variant?: TabsVariant;
  children?: React.ReactNode;
}

export function Tabs({
  defaultValue = "",
  value: controlledValue,
  onValueChange,
  variant = "default",
  children,
  className,
  ...props
}: TabsProps) {
  const [uncontrolledValue, setUncontrolledValue] = React.useState(defaultValue);

  const activeValue = controlledValue !== undefined ? controlledValue : uncontrolledValue;

  const handleValueChange = React.useCallback(
    (newVal: string) => {
      if (controlledValue === undefined) {
        setUncontrolledValue(newVal);
      }
      onValueChange?.(newVal);
    },
    [controlledValue, onValueChange],
  );

  return (
    <TabsContext.Provider
      value={{
        value: activeValue,
        onValueChange: handleValueChange,
        variant,
      }}
    >
      <div className={cn("flex flex-col", className)} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

const TabsListContext = React.createContext<{ variant: TabsVariant }>({ variant: "default" });

export interface TabsListProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: TabsVariant;
}

export const TabsList = React.forwardRef<HTMLDivElement, TabsListProps>(
  ({ variant: listVariant, className, children, ...props }, ref) => {
    const parentContext = React.useContext(TabsContext);
    const activeVariant = listVariant || parentContext?.variant || "default";

    if (activeVariant === "line") {
      return (
        <TabsListContext.Provider value={{ variant: "line" }}>
          <div
            ref={ref}
            role="tablist"
            className={cn(
              "flex h-40 items-center gap-16 border-b border-line bg-transparent p-0 font-sans text-secondary overflow-x-hidden overflow-y-hidden no-scrollbar",
              className,
            )}
            {...props}
          >
            {children}
          </div>
        </TabsListContext.Provider>
      );
    }

    if (activeVariant === "folder") {
      return (
        <TabsListContext.Provider value={{ variant: "folder" }}>
          <div
            ref={ref}
            role="tablist"
            className={cn(
              "flex items-center gap-2 border-b border-line bg-subtle/60 px-6 pt-6 font-sans text-secondary overflow-x-auto no-scrollbar",
              className,
            )}
            {...props}
          >
            {children}
          </div>
        </TabsListContext.Provider>
      );
    }

    return (
      <TabsListContext.Provider value={{ variant: "default" }}>
        <div
          ref={ref}
          role="tablist"
          className={cn(
            "inline-flex h-38 items-center justify-center rounded-xl bg-subtle/80 border border-line/60 p-3 text-secondary font-sans gap-3 backdrop-blur-xs shadow-2xs",
            className,
          )}
          {...props}
        >
          {children}
        </div>
      </TabsListContext.Provider>
    );
  },
);
TabsList.displayName = "TabsList";

export interface TabsTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
}

export const TabsTrigger = React.forwardRef<HTMLButtonElement, TabsTriggerProps>(
  ({ value, children, className, disabled, onClick, ...props }, ref) => {
    const { value: activeValue, onValueChange } = useTabs();
    const { variant } = React.useContext(TabsListContext);

    const isSelected = activeValue === value;

    if (variant === "line") {
      return (
        <button
          ref={ref}
          role="tab"
          type="button"
          aria-selected={isSelected}
          data-state={isSelected ? "active" : "inactive"}
          disabled={disabled}
          onClick={(e) => {
            onClick?.(e);
            if (!e.defaultPrevented) {
              onValueChange(value);
            }
          }}
          className={cn(
            "relative inline-flex h-full box-border cursor-pointer select-none items-center gap-8 border-b-2 px-4 font-sans text-body font-medium tracking-tight outline-none transition-colors focus-visible:outline-2 focus-visible:outline-line-focus disabled:pointer-events-none disabled:opacity-50",
            isSelected
              ? "border-primary font-semibold text-primary"
              : "border-transparent text-secondary hover:border-line hover:text-primary",
            className,
          )}
          {...props}
        >
          {children}
        </button>
      );
    }

    if (variant === "folder") {
      return (
        <button
          ref={ref}
          role="tab"
          type="button"
          aria-selected={isSelected}
          data-state={isSelected ? "active" : "inactive"}
          disabled={disabled}
          onClick={(e) => {
            onClick?.(e);
            if (!e.defaultPrevented) {
              onValueChange(value);
            }
          }}
          className={cn(
            "group relative inline-flex cursor-pointer select-none items-center gap-6 rounded-t-lg border-t border-l border-r px-12 py-6 font-sans text-xs font-medium outline-none transition-all -mb-px disabled:pointer-events-none disabled:opacity-50",
            isSelected
              ? "border-line bg-canvas text-primary font-semibold shadow-xs z-10"
              : "border-transparent bg-transparent text-secondary hover:bg-canvas/50 hover:text-primary",
            className,
          )}
          {...props}
        >
          {children}
        </button>
      );
    }

    return (
      <button
        ref={ref}
        role="tab"
        type="button"
        aria-selected={isSelected}
        data-state={isSelected ? "active" : "inactive"}
        disabled={disabled}
        onClick={(e) => {
          onClick?.(e);
          if (!e.defaultPrevented) {
            onValueChange(value);
          }
        }}
        className={cn(
          "inline-flex cursor-pointer select-none items-center justify-center whitespace-nowrap rounded-lg px-12 py-5 font-sans text-sm font-medium outline-none transition-all focus-visible:outline-2 focus-visible:outline-line-focus disabled:pointer-events-none disabled:opacity-50",
          isSelected
            ? "bg-canvas font-semibold text-primary shadow-xs border border-line/60"
            : "text-secondary hover:text-primary",
          className,
        )}
        {...props}
      >
        {children}
      </button>
    );
  },
);
TabsTrigger.displayName = "TabsTrigger";

export interface TabsContentProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
}

export const TabsContent = React.forwardRef<HTMLDivElement, TabsContentProps>(
  ({ value, className, children, ...props }, ref) => {
    const { value: activeValue } = useTabs();
    if (activeValue !== value) return null;

    return (
      <div
        ref={ref}
        role="tabpanel"
        data-state="active"
        className={cn("focus-visible:outline-none font-sans", className)}
        {...props}
      >
        {children}
      </div>
    );
  },
);
TabsContent.displayName = "TabsContent";
