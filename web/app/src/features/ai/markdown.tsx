import { marked, type Token, type Tokens } from "marked";
import { Fragment, type ReactNode } from "react";
import { CodeBlock } from "@/components/ai-elements/code-block";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

export interface MarkdownProps {
  text: string;
  className?: string;
  /** While the model is still streaming tokens */
  streaming?: boolean;
}

function safeHref(href: string): string | null {
  if (!href) return null;
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  try {
    const url = new URL(href);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function renderInlineTokens(tokens?: Token[]): ReactNode {
  if (!tokens || tokens.length === 0) return null;
  return tokens.map((t, idx) => {
    const key = `inline-${idx}-${t.type}`;
    switch (t.type) {
      case "text": {
        const textToken = t as Tokens.Text;
        if (textToken.tokens && textToken.tokens.length > 0) {
          return <Fragment key={key}>{renderInlineTokens(textToken.tokens)}</Fragment>;
        }
        return <Fragment key={key}>{textToken.text}</Fragment>;
      }
      case "strong":
        return (
          <strong key={key} className="font-semibold text-primary">
            {renderInlineTokens((t as Tokens.Strong).tokens)}
          </strong>
        );
      case "em":
        return (
          <em key={key} className="italic">
            {renderInlineTokens((t as Tokens.Em).tokens)}
          </em>
        );
      case "codespan":
        return (
          <code
            key={key}
            className="rounded-md bg-subtle px-5 py-2 font-mono text-[13px] text-primary border border-line/50"
          >
            {(t as Tokens.Codespan).text}
          </code>
        );
      case "link": {
        const linkToken = t as Tokens.Link;
        const href = safeHref(linkToken.href);
        return href ? (
          <a
            key={key}
            href={href}
            className="font-medium text-primary underline underline-offset-2 hover:opacity-80 inline-flex items-center gap-1"
            target={href.startsWith("/") ? undefined : "_blank"}
            rel="noreferrer"
          >
            {renderInlineTokens(linkToken.tokens)}
          </a>
        ) : (
          <span key={key}>{renderInlineTokens(linkToken.tokens)}</span>
        );
      }
      case "del":
        return (
          <del key={key} className="line-through opacity-70">
            {renderInlineTokens((t as Tokens.Del).tokens)}
          </del>
        );
      case "br":
        return <br key={key} />;
      case "escape":
        return <Fragment key={key}>{(t as Tokens.Escape).text}</Fragment>;
      default:
        return "raw" in t ? <Fragment key={key}>{t.raw}</Fragment> : null;
    }
  });
}

function renderBlockTokens(tokens: Token[]): ReactNode[] {
  return tokens.map((token, idx) => {
    const key = `block-${idx}-${token.type}`;
    switch (token.type) {
      case "table": {
        const table = token as Tokens.Table;
        return (
          <div
            key={key}
            className="my-12 max-w-full overflow-x-auto rounded-xl border border-line bg-canvas shadow-2xs"
          >
            <Table className="text-sm">
              <TableHeader className="bg-subtle/70 border-b border-line">
                <TableRow className="hover:bg-transparent">
                  {table.header.map((col, cIdx) => (
                    <TableHead
                      key={cIdx}
                      className={cn(
                        "h-34 px-14 py-8 text-xs font-semibold text-primary",
                        col.align === "center" && "text-center",
                        col.align === "right" && "text-right",
                        (!col.align || col.align === "left") && "text-left",
                      )}
                    >
                      {renderInlineTokens(col.tokens)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {table.rows.map((row, rIdx) => (
                  <TableRow
                    key={rIdx}
                    className="border-b border-line/50 last:border-b-0 hover:bg-subtle/40 transition-colors"
                  >
                    {row.map((cell, cellIdx) => (
                      <TableCell
                        key={cellIdx}
                        className={cn(
                          "px-14 py-10 text-sm leading-relaxed text-primary",
                          cell.align === "center" && "text-center",
                          cell.align === "right" && "text-right",
                          (!cell.align || cell.align === "left") && "text-left",
                        )}
                      >
                        {renderInlineTokens(cell.tokens)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        );
      }
      case "code": {
        const code = token as Tokens.Code;
        return <CodeBlock key={key} code={code.text} language={code.lang || "plaintext"} />;
      }
      case "blockquote": {
        const bq = token as Tokens.Blockquote;
        return (
          <blockquote
            key={key}
            className="my-12 border-l-2 border-line-focus/50 bg-subtle/40 py-8 pl-16 pr-12 italic text-secondary text-sm leading-relaxed rounded-r-xl"
          >
            {renderBlockTokens(bq.tokens)}
          </blockquote>
        );
      }
      case "list": {
        const list = token as Tokens.List;
        const ListTag = list.ordered ? "ol" : "ul";
        return (
          <ListTag
            key={key}
            className={cn(
              "my-10 space-y-6 pl-20 text-sm leading-relaxed text-primary",
              list.ordered ? "list-decimal" : "list-disc",
            )}
          >
            {list.items.map((item, itemIdx) => {
              if (item.task) {
                return (
                  <li key={itemIdx} className="flex items-start gap-8 list-none -ml-20">
                    <input
                      type="checkbox"
                      disabled
                      checked={item.checked}
                      className="mt-3 size-14 rounded accent-primary shrink-0 cursor-default"
                    />
                    <div className="flex-1 min-w-0">
                      {item.tokens ? renderBlockTokens(item.tokens) : item.text}
                    </div>
                  </li>
                );
              }
              return (
                <li key={itemIdx}>{item.tokens ? renderBlockTokens(item.tokens) : item.text}</li>
              );
            })}
          </ListTag>
        );
      }
      case "heading": {
        const heading = token as Tokens.Heading;
        const HeadingTag = `h${Math.min(heading.depth, 6)}` as
          | "h1"
          | "h2"
          | "h3"
          | "h4"
          | "h5"
          | "h6";
        const headingClasses =
          {
            1: "mt-18 mb-8 text-xl font-bold tracking-tight text-primary",
            2: "mt-16 mb-6 text-lg font-semibold tracking-tight text-primary",
            3: "mt-14 mb-6 text-base font-semibold text-primary",
            4: "mt-10 mb-4 text-sm font-semibold text-primary",
            5: "mt-8 mb-4 text-sm font-medium text-primary",
            6: "mt-8 mb-4 text-sm font-medium text-primary",
          }[heading.depth] || "mt-8 mb-4 text-sm font-medium text-primary";

        return (
          <HeadingTag key={key} className={headingClasses}>
            {renderInlineTokens(heading.tokens)}
          </HeadingTag>
        );
      }
      case "paragraph": {
        const p = token as Tokens.Paragraph;
        return (
          <p
            key={key}
            className="my-8 first:mt-0 last:mb-0 text-sm leading-relaxed text-primary break-words"
          >
            {renderInlineTokens(p.tokens)}
          </p>
        );
      }
      case "hr":
        return <hr key={key} className="my-16 border-line" />;
      case "space":
        return null;
      default:
        if ("tokens" in token && Array.isArray((token as { tokens?: Token[] }).tokens)) {
          return (
            <Fragment key={key}>
              {renderBlockTokens((token as { tokens: Token[] }).tokens)}
            </Fragment>
          );
        }
        return "raw" in token ? (
          <p key={key} className="my-4 text-caption leading-relaxed text-primary">
            {token.raw}
          </p>
        ) : null;
    }
  });
}

/** Complete an unclosed code block during streaming so marked parses it correctly */
function sanitizeStreamingMarkdown(raw: string): string {
  const fenceCount = (raw.match(/```/g) || []).length;
  if (fenceCount % 2 !== 0) {
    return `${raw}\n\`\`\``;
  }
  return raw;
}

/** Markdown rendered as safe React elements supporting GFM tables, code blocks, task lists, and streaming */
export function Markdown({ text, className, streaming = false }: MarkdownProps) {
  if (!text.trim() && !streaming) return null;

  const contentToParse = streaming ? sanitizeStreamingMarkdown(text) : text;
  let tokens: Token[] = [];
  try {
    tokens = marked.lexer(contentToParse);
  } catch {
    // If lexer throws on malformed text, fallback gracefully
    return (
      <div
        className={cn(
          "text-caption leading-relaxed text-primary whitespace-pre-wrap break-words",
          className,
        )}
      >
        {text}
        {streaming && (
          <span
            className="ml-2 inline-block h-[1em] w-[3px] animate-pulse rounded-full bg-primary/60 align-text-bottom"
            aria-hidden
          />
        )}
      </div>
    );
  }

  return (
    <div
      className={cn("space-y-4 text-caption leading-relaxed text-primary break-words", className)}
    >
      {renderBlockTokens(tokens)}
      {streaming && (
        <span
          className="ml-2 inline-block h-[1em] w-[3px] animate-pulse rounded-full bg-primary/60 align-text-bottom"
          aria-hidden
        />
      )}
    </div>
  );
}
