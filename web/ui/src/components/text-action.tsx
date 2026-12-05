import type { ReactNode } from "react";
import { Button, Link, type LinkProps } from "react-aria-components";

const textAction = [
  "cursor-pointer rounded-mark text-label text-primary outline-none",
  "data-hovered:underline",
  "data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-focus-visible:outline-line-focus",
].join(" ");

type Target = { href: LinkProps["href"]; onPress?: never } | { href?: never; onPress: () => void };

export type TextActionProps = Target & {
  children: ReactNode;
  prompt?: string;
};

export function TextAction({ children, prompt, ...target }: TextActionProps) {
  return (
    <p className="flex min-h-22 flex-wrap items-center gap-4">
      {prompt && <span className="text-body-small text-secondary">{prompt}</span>}
      {target.href !== undefined ? (
        <Link href={target.href} className={textAction}>
          {children}
        </Link>
      ) : (
        <Button onPress={target.onPress} className={textAction}>
          {children}
        </Button>
      )}
    </p>
  );
}
