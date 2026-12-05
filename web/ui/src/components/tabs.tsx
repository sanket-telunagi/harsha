import {
  type ButtonHTMLAttributes,
  createContext,
  type HTMLAttributes,
  type ReactNode,
  useContext,
  useState,
} from "react";

export type TabsVariant = "default" | "line";

interface TabsContextValue {
  value: string;
  onValueChange: (val: string) => void;
  variant: TabsVariant;
}

const TabsContext = createContext<TabsContextValue | null>(null);

export interface TabsProps extends HTMLAttributes<HTMLDivElement> {
  defaultValue?: string;
  value?: string;
  onValueChange?: (val: string) => void;
  variant?: TabsVariant;
  children: ReactNode;
}

export function Tabs({
  defaultValue = "",
  value: controlledValue,
  onValueChange,
  variant = "default",
  children,
  className = "",
  ...props
}: TabsProps) {
  const [uncontrolledValue, setUncontrolledValue] = useState(defaultValue);

  const activeValue = controlledValue !== undefined ? controlledValue : uncontrolledValue;

  const handleValueChange = (newVal: string) => {
    if (controlledValue === undefined) {
      setUncontrolledValue(newVal);
    }
    onValueChange?.(newVal);
  };

  return (
    <TabsContext.Provider
      value={{
        value: activeValue,
        onValueChange: handleValueChange,
        variant,
      }}
    >
      <div className={`flex flex-col ${className}`} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export interface TabsListProps extends HTMLAttributes<HTMLDivElement> {
  variant?: TabsVariant;
}

export function TabsList({
  variant: listVariant,
  className = "",
  children,
  ...props
}: TabsListProps) {
  const ctx = useContext(TabsContext);
  const activeVariant = listVariant || ctx?.variant || "default";

  if (activeVariant === "line") {
    return (
      <TabsContext.Provider
        value={
          ctx
            ? { ...ctx, variant: "line" }
            : { value: "", onValueChange: () => {}, variant: "line" }
        }
      >
        <div
          role="tablist"
          className={`flex items-center gap-24 border-b border-line ${className}`}
          {...props}
        >
          {children}
        </div>
      </TabsContext.Provider>
    );
  }

  return (
    <TabsContext.Provider
      value={
        ctx
          ? { ...ctx, variant: "default" }
          : { value: "", onValueChange: () => {}, variant: "default" }
      }
    >
      <div
        role="tablist"
        className={`inline-flex items-center gap-4 rounded-control border border-line bg-subtle p-2 ${className}`}
        {...props}
      >
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export interface TabsTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
}

export function TabsTrigger({
  value,
  children,
  className = "",
  disabled,
  ...props
}: TabsTriggerProps) {
  const ctx = useContext(TabsContext);
  if (!ctx) {
    throw new Error("TabsTrigger must be used within a Tabs component");
  }

  const isSelected = ctx.value === value;

  if (ctx.variant === "line") {
    return (
      <button
        role="tab"
        type="button"
        aria-selected={isSelected}
        disabled={disabled}
        onClick={() => ctx.onValueChange(value)}
        className={`relative -mb-px flex items-center gap-8 border-b-2 pb-8 pt-4 text-label transition-colors focus-visible:outline-2 focus-visible:outline-line-focus ${
          isSelected
            ? "border-line-focus font-semibold text-primary"
            : "border-transparent text-secondary hover:border-line hover:text-primary"
        } ${disabled ? "cursor-not-allowed text-disabled opacity-50" : ""} ${className}`}
        {...props}
      >
        {children}
      </button>
    );
  }

  return (
    <button
      role="tab"
      type="button"
      aria-selected={isSelected}
      disabled={disabled}
      onClick={() => ctx.onValueChange(value)}
      className={`flex items-center gap-6 rounded-control px-10 py-5 text-label transition-colors focus-visible:outline-2 focus-visible:outline-line-focus ${
        isSelected
          ? "bg-canvas font-semibold text-primary shadow-xs border border-line/60"
          : "text-secondary hover:text-primary"
      } ${disabled ? "cursor-not-allowed text-disabled opacity-50" : ""} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export interface TabsContentProps extends HTMLAttributes<HTMLDivElement> {
  value: string;
}

export function TabsContent({ value, children, className = "", ...props }: TabsContentProps) {
  const ctx = useContext(TabsContext);
  if (!ctx) {
    throw new Error("TabsContent must be used within a Tabs component");
  }

  if (ctx.value !== value) {
    return null;
  }

  return (
    <div
      role="tabpanel"
      className={`pt-12 focus-visible:outline-2 focus-visible:outline-line-focus ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
