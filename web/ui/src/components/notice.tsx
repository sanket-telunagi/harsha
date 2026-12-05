import type { ReactNode } from "react";

export interface NoticeProps {
  title: string;
  children: ReactNode;
}

export function Notice({ title, children }: NoticeProps) {
  return (
    <div className="flex flex-col gap-6 rounded-control bg-subtle px-16 py-14">
      <p className="text-label-strong text-primary">{title}</p>
      <p className="text-caption text-secondary">{children}</p>
    </div>
  );
}
