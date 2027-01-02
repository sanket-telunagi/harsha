import { Check, Copy } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

export interface CopyTagProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "value" | "children"> {
  /** Exact text copied to the clipboard. */
  value: string;
  /** Optional shortened/masked label rendered inside the tag (defaults to `value`). */
  display?: React.ReactNode;
  /** Place the copy icon before or after the value (default: "start"). */
  iconSide?: "start" | "end";
  /** Render in monospace (default: true — ideal for IDs, keys, hashes, prefixes). */
  mono?: boolean;
  /** Optional callback invoked after a successful copy. */
  onCopied?: (value: string) => void;
}

export function CopyTag({
  value,
  display,
  iconSide = "start",
  mono = true,
  onCopied,
  onClick,
  className,
  title,
  ...props
}: CopyTagProps) {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onClick?.(e);
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(value).then(() => {
        setCopied(true);
        onCopied?.(value);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), 1500);
      });
    }
  };

  const icon = copied ? (
    <Check
      className="size-12 shrink-0 text-emerald-600 dark:text-emerald-400"
      strokeWidth={2}
      aria-hidden="true"
    />
  ) : (
    <Copy
      className="size-12 shrink-0 text-secondary transition-colors group-hover:text-primary"
      strokeWidth={1.75}
      aria-hidden="true"
    />
  );

  return (
    <button
      type="button"
      onClick={handleClick}
      title={title ?? (copied ? "Copied" : `Copy ${value}`)}
      aria-label={props["aria-label"] ?? (copied ? "Copied to clipboard" : `Copy ${value}`)}
      className={cn(
        "group inline-flex min-h-[26px] max-w-full cursor-pointer select-none items-center gap-[6px] rounded-md border border-line bg-subtle px-[10px] py-[4px] text-[12px] leading-[16px] text-primary transition-colors",
        "hover:border-line-strong hover:bg-line/50",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
        mono && "font-mono tabular-nums",
        className,
      )}
      {...props}
    >
      {iconSide === "start" && icon}
      <span className="min-w-0 truncate">{display ?? value}</span>
      {iconSide === "end" && icon}
    </button>
  );
}
