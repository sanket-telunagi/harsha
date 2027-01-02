import { cn } from "@/lib/utils";

function formatValue(value: unknown): string {
  if (value === undefined) return "—";
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
}

export function DiffViewer({
  before,
  after,
  className,
}: {
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  className?: string;
}) {
  const keys = Array.from(
    new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]),
  ).sort();

  if (keys.length === 0) {
    return (
      <div className={cn("rounded-lg border border-line bg-subtle/40 p-12 text-caption text-secondary", className)}>
        No field-level changes recorded.
      </div>
    );
  }

  return (
    <div className={cn("overflow-hidden rounded-lg border border-line", className)}>
      <table className="w-full text-left text-caption">
        <thead className="border-b border-line bg-subtle/60 text-eyebrow uppercase tracking-wider text-secondary">
          <tr>
            <th className="px-10 py-8 font-semibold">Field</th>
            <th className="px-10 py-8 font-semibold">Before</th>
            <th className="px-10 py-8 font-semibold">After</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {keys.map((key) => {
            const oldVal = before?.[key];
            const newVal = after?.[key];
            return (
              <tr key={key} className="align-top">
                <td className="px-10 py-8 font-mono text-primary whitespace-nowrap">{key}</td>
                <td className="px-10 py-8 font-mono text-secondary break-all bg-red-500/5">
                  {formatValue(oldVal)}
                </td>
                <td className="px-10 py-8 font-mono text-primary break-all bg-emerald-500/5">
                  {formatValue(newVal)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
