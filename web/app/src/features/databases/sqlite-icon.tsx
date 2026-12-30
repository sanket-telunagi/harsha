/** Simple SQLite-style mark for dialogs (not the official logo). */
export function SqliteIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      className={className}
      aria-hidden
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect x="8" y="6" width="32" height="36" rx="4" className="fill-[#003B57]" />
      <path
        d="M14 14h20M14 22h20M14 30h14"
        className="stroke-[#97D9F5]"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <ellipse cx="24" cy="40" rx="14" ry="3" className="fill-primary/15" />
      <text
        x="24"
        y="27"
        textAnchor="middle"
        className="fill-[#97D9F5] text-[11px] font-semibold"
        style={{ fontFamily: "system-ui, sans-serif" }}
      >
        SQL
      </text>
    </svg>
  );
}
