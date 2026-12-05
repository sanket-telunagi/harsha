import type { ReactNode, Ref } from "react";

export function Note({ children }: { children: ReactNode }) {
  return <p className="text-body-small text-secondary">{children}</p>;
}

export function FormMessage({
  children,
  ref,
}: {
  children: ReactNode;
  ref?: Ref<HTMLParagraphElement>;
}) {
  return (
    <p ref={ref} role="alert" tabIndex={-1} className="text-body-small text-error outline-none">
      {children}
    </p>
  );
}

export function InlineCode({ children }: { children: ReactNode }) {
  return <code className="font-mono">{children}</code>;
}
