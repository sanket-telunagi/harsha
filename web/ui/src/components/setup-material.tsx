import type { ReactNode } from "react";

export interface QrFrameProps {
  label: string;
  children?: ReactNode;
}

const qrSvgClass =
  "[&_svg]:block [&_svg]:h-full [&_svg]:w-full [&_svg]:max-h-full [&_svg]:max-w-full";

export function QrFrame({ label, children }: QrFrameProps) {
  return (
    <div
      role="img"
      aria-label={label}
      className="box-border size-148 rounded-input border border-line bg-subtle p-12 text-caption text-secondary"
    >
      <div className={`grid size-full min-h-0 min-w-0 place-items-center ${qrSvgClass}`}>
        {children ?? "QR code"}
      </div>
    </div>
  );
}

export interface CodeListProps {
  label: string;
  codes: readonly string[];
  columns?: 1 | 2;
}

export function CodeList({ label, codes, columns = 2 }: CodeListProps) {
  return (
    <ol
      aria-label={label}
      className={[
        "grid gap-x-24 gap-y-8 rounded-control bg-subtle px-16 py-14 font-mono text-body text-primary tabular-nums",
        columns === 2 ? "grid-cols-2" : "grid-cols-1",
      ].join(" ")}
    >
      {codes.map((code) => (
        <li key={code}>{code}</li>
      ))}
    </ol>
  );
}
