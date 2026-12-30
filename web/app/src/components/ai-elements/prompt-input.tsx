import { ArrowUp, Square } from "lucide-react";
import {
  type ComponentPropsWithoutRef,
  forwardRef,
  type KeyboardEvent,
  useEffect,
  useRef,
} from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface PromptInputProps extends ComponentPropsWithoutRef<"form"> {}

export function PromptInput({ children, className, onSubmit, ...props }: PromptInputProps) {
  return (
    <form
      className={cn(
        "relative rounded-2xl border border-line bg-field shadow-xs transition-[color,background-color,border-color,opacity,transform] focus-within:border-line-focus focus-within:shadow-sm overflow-hidden",
        className,
      )}
      onSubmit={onSubmit}
      {...props}
    >
      {children}
    </form>
  );
}

export interface PromptInputBodyProps extends ComponentPropsWithoutRef<"div"> {}

export function PromptInputBody({ children, className, ...props }: PromptInputBodyProps) {
  return (
    <div className={cn("px-14 pt-12 pb-8 space-y-6", className)} {...props}>
      {children}
    </div>
  );
}

export interface PromptInputTextareaProps extends ComponentPropsWithoutRef<"textarea"> {
  maxRows?: number;
  minRows?: number;
  onSubmitText?: () => void;
}

export const PromptInputTextarea = forwardRef<HTMLTextAreaElement, PromptInputTextareaProps>(
  function PromptInputTextarea(
    {
      className,
      value,
      onChange,
      onKeyDown,
      onSubmitText,
      minRows = 2,
      maxRows = 8,
      placeholder = "Ask anything or write a prompt…",
      ...props
    },
    forwardedRef,
  ) {
    const internalRef = useRef<HTMLTextAreaElement | null>(null);

    const adjustHeight = () => {
      const textarea = internalRef.current;
      if (!textarea) return;
      textarea.style.height = "auto";
      const singleRowHeight = 22;
      const minHeight = minRows * singleRowHeight;
      const maxHeight = maxRows * singleRowHeight;
      const nextHeight = Math.min(Math.max(textarea.scrollHeight, minHeight), maxHeight);
      textarea.style.height = `${nextHeight}px`;
    };

    useEffect(() => {
      adjustHeight();
    }, [value]);

    const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        onSubmitText?.();
      }
      onKeyDown?.(e);
    };

    return (
      <textarea
        ref={(el) => {
          internalRef.current = el;
          if (typeof forwardedRef === "function") forwardedRef(el);
          else if (forwardedRef) forwardedRef.current = el;
        }}
        value={value}
        onChange={(e) => {
          onChange?.(e);
          adjustHeight();
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        rows={minRows}
        className={cn(
          "w-full resize-none border-0 bg-transparent p-0 text-sm leading-relaxed text-primary placeholder:text-placeholder/70 focus:outline-none focus:ring-0",
          className,
        )}
        {...props}
      />
    );
  },
);

export interface PromptInputFooterProps extends ComponentPropsWithoutRef<"div"> {}

export function PromptInputFooter({ children, className, ...props }: PromptInputFooterProps) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-8 px-12 py-8 border-t border-line/40 bg-field",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface PromptInputToolsProps extends ComponentPropsWithoutRef<"div"> {}

export function PromptInputTools({ children, className, ...props }: PromptInputToolsProps) {
  return (
    <div className={cn("flex flex-wrap items-center gap-6 min-w-0 flex-1", className)} {...props}>
      {children}
    </div>
  );
}

export interface PromptInputSubmitProps extends ComponentPropsWithoutRef<typeof Button> {
  isStreaming?: boolean;
  onStop?: () => void;
}

export function PromptInputSubmit({
  isStreaming = false,
  onStop,
  disabled,
  className,
  ...props
}: PromptInputSubmitProps) {
  if (isStreaming) {
    return (
      <Button
        type="button"
        size="icon-sm"
        variant="secondary"
        className={cn(
          "size-32 rounded-full shrink-0 transition-[color,background-color,border-color,opacity,transform] hover:bg-subtle",
          className,
        )}
        onClick={onStop}
        aria-label="Stop generation"
        {...props}
      >
        <Square className="size-12 fill-current text-primary" />
      </Button>
    );
  }

  return (
    <Button
      type="submit"
      size="icon-sm"
      variant="default"
      disabled={disabled}
      className={cn(
        "size-32 rounded-full shrink-0 shadow-xs transition-[color,background-color,border-color,opacity,transform] disabled:opacity-40",
        className,
      )}
      aria-label="Send prompt"
      {...props}
    >
      <ArrowUp className="size-14" />
    </Button>
  );
}
