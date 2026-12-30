import { ChevronDown } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

interface AccordionContextType {
  value: string[];
  toggleItem: (val: string) => void;
}

const AccordionContext = React.createContext<AccordionContextType | null>(null);

export interface AccordionProps extends React.HTMLAttributes<HTMLDivElement> {
  type?: "single" | "multiple";
  value?: string | string[];
  defaultValue?: string | string[];
  onValueChange?: (value: string | string[]) => void;
  collapsible?: boolean;
}

export const Accordion = React.forwardRef<HTMLDivElement, AccordionProps>(
  (
    {
      className,
      type = "single",
      value: controlledValue,
      defaultValue,
      onValueChange,
      collapsible = true,
      children,
      ...props
    },
    ref,
  ) => {
    const isControlled = controlledValue !== undefined;
    const initialValues = () => {
      if (defaultValue === undefined) return [];
      return Array.isArray(defaultValue) ? defaultValue : [defaultValue];
    };

    const [internalValues, setInternalValues] = React.useState<string[]>(initialValues);
    const values = isControlled
      ? Array.isArray(controlledValue)
        ? controlledValue
        : controlledValue
          ? [controlledValue]
          : []
      : internalValues;

    const toggleItem = React.useCallback(
      (itemVal: string) => {
        let nextValues: string[];
        const isOpen = values.includes(itemVal);

        if (type === "single") {
          if (isOpen) {
            nextValues = collapsible ? [] : [itemVal];
          } else {
            nextValues = [itemVal];
          }
        } else {
          if (isOpen) {
            nextValues = values.filter((v) => v !== itemVal);
          } else {
            nextValues = [...values, itemVal];
          }
        }

        if (!isControlled) {
          setInternalValues(nextValues);
        }
        onValueChange?.(type === "single" ? (nextValues[0] ?? "") : nextValues);
      },
      [type, collapsible, values, isControlled, onValueChange],
    );

    return (
      <AccordionContext.Provider value={{ value: values, toggleItem }}>
        <div ref={ref} className={cn("divide-y divide-line", className)} {...props}>
          {children}
        </div>
      </AccordionContext.Provider>
    );
  },
);
Accordion.displayName = "Accordion";

interface AccordionItemContextType {
  value: string;
  isOpen: boolean;
}

const AccordionItemContext = React.createContext<AccordionItemContextType | null>(null);

export interface AccordionItemProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
}

export const AccordionItem = React.forwardRef<HTMLDivElement, AccordionItemProps>(
  ({ className, value, children, ...props }, ref) => {
    const context = React.useContext(AccordionContext);
    if (!context) throw new Error("AccordionItem must be used within Accordion");

    const isOpen = context.value.includes(value);

    return (
      <AccordionItemContext.Provider value={{ value, isOpen }}>
        <div ref={ref} className={cn("border-b border-line", className)} {...props}>
          {children}
        </div>
      </AccordionItemContext.Provider>
    );
  },
);
AccordionItem.displayName = "AccordionItem";

export interface AccordionTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {}

export const AccordionTrigger = React.forwardRef<HTMLButtonElement, AccordionTriggerProps>(
  ({ className, children, onClick, ...props }, ref) => {
    const accContext = React.useContext(AccordionContext);
    const itemContext = React.useContext(AccordionItemContext);
    if (!accContext || !itemContext) {
      throw new Error("AccordionTrigger must be used within AccordionItem");
    }

    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      accContext.toggleItem(itemContext.value);
      onClick?.(e);
    };

    return (
      <h3 className="flex">
        <button
          ref={ref}
          type="button"
          aria-expanded={itemContext.isOpen}
          onClick={handleClick}
          className={cn(
            "flex flex-1 items-center justify-between py-16 text-label-strong font-medium text-primary transition-colors hover:underline cursor-pointer [&[aria-expanded=true]>svg]:rotate-180",
            className,
          )}
          {...props}
        >
          {children}
          <ChevronDown className="size-16 shrink-0 transition-transform duration-200 text-secondary" />
        </button>
      </h3>
    );
  },
);
AccordionTrigger.displayName = "AccordionTrigger";

export interface AccordionContentProps extends React.HTMLAttributes<HTMLDivElement> {}

export const AccordionContent = React.forwardRef<HTMLDivElement, AccordionContentProps>(
  ({ className, children, ...props }, ref) => {
    const itemContext = React.useContext(AccordionItemContext);
    if (!itemContext) {
      throw new Error("AccordionContent must be used within AccordionItem");
    }

    if (!itemContext.isOpen) return null;

    return (
      <div
        ref={ref}
        className={cn(
          "overflow-hidden pb-16 pt-0 text-caption text-secondary animate-accordion-down",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    );
  },
);
AccordionContent.displayName = "AccordionContent";
