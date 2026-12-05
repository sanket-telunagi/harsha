import { Check, Copy, RotateCcw, Sparkles } from "lucide-react";
import { type ComponentPropsWithoutRef, useCallback, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface MessageProps extends ComponentPropsWithoutRef<"div"> {
  variant: "user" | "assistant" | "system";
}

export function Message({ variant, children, className, ...props }: MessageProps) {
  return (
    <div
      data-variant={variant}
      className={cn(
        "group relative flex w-full gap-12",
        variant === "user" ? "justify-end items-end" : "justify-start items-start",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface MessageAvatarProps extends ComponentPropsWithoutRef<typeof Avatar> {
  variant?: "user" | "assistant" | "system";
  src?: string;
  fallback?: React.ReactNode;
}

export function MessageAvatar({
  variant = "assistant",
  src,
  fallback,
  className,
  ...props
}: MessageAvatarProps) {
  return (
    <Avatar
      size="sm"
      className={cn(
        "size-28 shrink-0 select-none border border-line/60 rounded-xl shadow-2xs text-primary",
        variant === "user" ? "bg-subtle text-primary" : "mt-2 bg-subtle text-primary",
        className,
      )}
      {...props}
    >
      {src && <AvatarImage src={src} />}
      <AvatarFallback className="text-xs font-medium">
        {fallback ?? (variant === "user" ? "U" : <Sparkles className="size-14" />)}
      </AvatarFallback>
    </Avatar>
  );
}

export interface MessageContentProps extends ComponentPropsWithoutRef<"div"> {
  variant?: "user" | "assistant" | "system";
}

export function MessageContent({
  variant = "assistant",
  children,
  className,
  ...props
}: MessageContentProps) {
  if (variant === "user") {
    return (
      <div
        className={cn(
          "max-w-[85%] rounded-2xl rounded-br-xs bg-subtle border border-line/60 px-14 py-10 text-sm leading-relaxed text-primary shadow-2xs selection:bg-primary selection:text-on-action",
          className,
        )}
        {...props}
      >
        <div className="whitespace-pre-wrap break-words">{children}</div>
      </div>
    );
  }

  return (
    <div
      className={cn("min-w-0 flex-1 space-y-12 text-sm leading-relaxed text-primary", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export interface MessageResponseProps extends ComponentPropsWithoutRef<"div"> {}

export function MessageResponse({ children, className, ...props }: MessageResponseProps) {
  return (
    <div className={cn("min-w-0 break-words leading-relaxed", className)} {...props}>
      {children}
    </div>
  );
}

export interface MessageActionsProps extends ComponentPropsWithoutRef<"div"> {}

export function MessageActions({ children, className, ...props }: MessageActionsProps) {
  return (
    <div
      className={cn(
        "flex items-center gap-6 pt-8 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface MessageActionProps extends ComponentPropsWithoutRef<typeof Button> {
  tooltip?: string;
}

export function MessageAction({ tooltip, children, className, ...props }: MessageActionProps) {
  const button = (
    <Button
      size="icon-xs"
      variant="ghost"
      className={cn(
        "size-28 rounded-lg text-secondary hover:text-primary hover:bg-subtle transition-colors",
        className,
      )}
      {...props}
    >
      {children}
    </Button>
  );

  if (!tooltip) return button;

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="bottom" className="text-xs">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

export function MessageCopyAction({ content }: { content: string }) {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(async () => {
    if (copied) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore
    }
  }, [content, copied]);

  return (
    <MessageAction
      tooltip={copied ? "Copied!" : "Copy message"}
      onClick={copy}
      aria-label="Copy message"
    >
      {copied ? <Check className="size-13 text-line-selected" /> : <Copy className="size-13" />}
    </MessageAction>
  );
}

export function MessageRetryAction({ onRetry }: { onRetry: () => void }) {
  return (
    <MessageAction tooltip="Retry response" onClick={onRetry} aria-label="Retry response">
      <RotateCcw className="size-13" />
    </MessageAction>
  );
}
