import { ArrowDown, Sparkles } from "lucide-react";
import {
  type ComponentPropsWithoutRef,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ConversationContextValue {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  isAtBottom: boolean;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
  onScroll: () => void;
}

const ConversationContext = createContext<ConversationContextValue | null>(null);

export function useConversation() {
  const context = useContext(ConversationContext);
  if (!context) {
    throw new Error("useConversation must be used within a Conversation");
  }
  return context;
}

export interface ConversationProps extends ComponentPropsWithoutRef<"div"> {
  autoScroll?: boolean;
}

export function Conversation({
  children,
  className,
  autoScroll = true,
  ...props
}: ConversationProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior,
      });
    }
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const threshold = 40;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
    setIsAtBottom(atBottom);
  }, []);

  useEffect(() => {
    if (autoScroll && isAtBottom) {
      scrollToBottom("instant");
    }
  }, [autoScroll, isAtBottom, scrollToBottom, children]);

  return (
    <ConversationContext.Provider
      value={{ scrollRef, isAtBottom, scrollToBottom, onScroll: handleScroll }}
    >
      <div
        className={cn("relative flex h-full min-h-0 w-full flex-col overflow-hidden", className)}
        {...props}
      >
        {children}
      </div>
    </ConversationContext.Provider>
  );
}

export interface ConversationContentProps extends ComponentPropsWithoutRef<"div"> {}

export function ConversationContent({ children, className, ...props }: ConversationContentProps) {
  const { scrollRef, onScroll } = useConversation();

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      className={cn(
        "flex-1 min-h-0 overflow-y-auto px-16 py-16 space-y-16 overscroll-contain",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface ConversationScrollButtonProps extends ComponentPropsWithoutRef<"button"> {}

export function ConversationScrollButton({ className, ...props }: ConversationScrollButtonProps) {
  const { isAtBottom, scrollToBottom } = useConversation();

  if (isAtBottom) return null;

  return (
    <Button
      type="button"
      size="icon-xs"
      variant="secondary"
      className={cn(
        "absolute bottom-16 right-16 z-20 size-32 rounded-full border border-line bg-canvas shadow-md transition-[color,background-color,border-color,opacity,transform] hover:bg-subtle",
        className,
      )}
      onClick={() => scrollToBottom("smooth")}
      aria-label="Scroll to bottom"
      {...props}
    >
      <ArrowDown className="size-14 text-primary" />
    </Button>
  );
}

export interface ConversationEmptyProps extends ComponentPropsWithoutRef<"div"> {
  icon?: React.ReactNode;
  title?: string;
  description?: string;
}

export function ConversationEmpty({
  icon,
  title = "How can I help you today?",
  description,
  children,
  className,
  ...props
}: ConversationEmptyProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center p-20 text-center space-y-16 my-auto max-w-[420px] mx-auto",
        className,
      )}
      {...props}
    >
      <div className="flex flex-col items-center gap-12">
        <div className="size-48 rounded-2xl bg-subtle border border-line/60 flex items-center justify-center text-primary">
          {icon ?? <Sparkles className="size-22" />}
        </div>
        <div className="space-y-6">
          <h3 className="text-base font-semibold text-primary tracking-tight">{title}</h3>
          {description && <p className="text-sm text-secondary leading-relaxed">{description}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}
