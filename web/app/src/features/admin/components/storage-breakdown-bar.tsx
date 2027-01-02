import { formatBytes, type StorageSegment } from "../api";

const SEGMENT_COLORS = [
  "bg-zinc-900 dark:bg-zinc-100",
  "bg-zinc-500",
  "bg-sky-500",
  "bg-emerald-500",
];

export function StorageBreakdownBar({ segments }: { segments: StorageSegment[] }) {
  const total = Math.max(
    1,
    segments.reduce((acc, s) => acc + Math.max(0, s.bytes), 0),
  );

  return (
    <div className="flex flex-col gap-10">
      <div className="flex h-12 w-full overflow-hidden rounded-full border border-line bg-subtle">
        {segments.map((seg, idx) => {
          const pct = (Math.max(0, seg.bytes) / total) * 100;
          if (pct <= 0) return null;
          return (
            <div
              key={seg.id}
              title={`${seg.label}: ${formatBytes(seg.bytes)}`}
              style={{ width: `${Math.max(pct, 1.5)}%` }}
              className={SEGMENT_COLORS[idx % SEGMENT_COLORS.length]}
            />
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-16 gap-y-6">
        {segments.map((seg, idx) => (
          <div key={seg.id} className="flex items-center gap-6 text-caption">
            <span
              className={`size-8 rounded-full ${SEGMENT_COLORS[idx % SEGMENT_COLORS.length]}`}
            />
            <span className="text-secondary">{seg.label}</span>
            <span className="font-mono text-primary tabular-nums">{formatBytes(seg.bytes)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
