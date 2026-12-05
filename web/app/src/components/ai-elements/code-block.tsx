import { Check, Copy } from "lucide-react";
import { type ComponentPropsWithoutRef, useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface CodeBlockProps extends ComponentPropsWithoutRef<"div"> {
  code: string;
  language?: string;
  filename?: string;
  showLineNumbers?: boolean;
}

export function CodeBlock({
  code,
  language = "plaintext",
  filename,
  showLineNumbers = false,
  className,
  ...props
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const onCopy = useCallback(async () => {
    if (copied) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback or ignore clipboard errors
    }
  }, [code, copied]);

  const lines = code.replace(/\r\n/g, "\n").split("\n");

  return (
    <div
      className={cn(
        "my-12 overflow-hidden rounded-xl border border-line bg-subtle/40 shadow-2xs",
        className,
      )}
      {...props}
    >
      <div className="flex h-34 items-center justify-between border-b border-line/60 bg-subtle/80 px-14 text-xs text-secondary">
        <div className="flex items-center gap-8">
          <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-secondary">
            {language || "code"}
          </span>
          {filename && <span className="font-mono text-xs text-primary/80">{filename}</span>}
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="h-26 gap-6 px-8 rounded-md text-xs font-medium text-secondary hover:text-primary hover:bg-canvas transition-colors"
          onClick={onCopy}
          aria-label={copied ? "Copied code" : "Copy code"}
        >
          {copied ? (
            <>
              <Check className="size-12 text-line-selected" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="size-12" />
              <span>Copy</span>
            </>
          )}
        </Button>
      </div>
      <div className="overflow-x-auto p-14 font-mono text-xs leading-relaxed text-primary">
        {showLineNumbers ? (
          <table className="border-collapse font-mono text-xs">
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-subtle/50">
                  <td className="select-none pr-10 text-right text-[11px] text-secondary/50">
                    {idx + 1}
                  </td>
                  <td className="whitespace-pre">{line}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <pre className="font-mono text-xs whitespace-pre">
            <code>{code}</code>
          </pre>
        )}
      </div>
    </div>
  );
}
