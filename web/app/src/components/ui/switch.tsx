import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { cn } from "@/lib/utils";

export interface SwitchProps {
  id?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  name?: string;
  className?: string;
  "aria-label"?: string;
  title?: string;
}

export function Switch({
  id,
  checked,
  defaultChecked,
  onCheckedChange,
  disabled = false,
  name,
  className,
  ...props
}: SwitchProps) {
  return (
    <BaseSwitch.Root
      id={id}
      name={name}
      checked={checked}
      defaultChecked={defaultChecked}
      onCheckedChange={(nextChecked) => onCheckedChange?.(nextChecked)}
      disabled={disabled}
      className={cn(
        "relative inline-flex h-16 w-28 shrink-0 items-center rounded-full border border-line-strong bg-subtle transition-colors duration-150 cursor-pointer",
        "data-[checked]:border-transparent data-[checked]:bg-action",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
        "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      <BaseSwitch.Thumb
        className={cn(
          "block size-12 rounded-full bg-field border border-line/60 shadow-xs transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
          "translate-x-1 data-[checked]:translate-x-13 data-[checked]:bg-on-action data-[checked]:border-transparent",
        )}
      />
    </BaseSwitch.Root>
  );
}
