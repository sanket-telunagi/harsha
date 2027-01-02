import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
    <div className={cn("overflow-hidden rounded-lg border border-line bg-field", className)}>
      <Table className="text-caption">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-34 px-10">Field</TableHead>
            <TableHead className="h-34 px-10">Before</TableHead>
            <TableHead className="h-34 px-10">After</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {keys.map((key) => {
            const oldVal = before?.[key];
            const newVal = after?.[key];
            return (
              <TableRow key={key} className="align-top hover:bg-transparent">
                <TableCell className="px-10 py-8 font-mono text-caption text-primary whitespace-nowrap">
                  {key}
                </TableCell>
                <TableCell className="bg-red-500/5 px-10 py-8 font-mono text-caption text-secondary break-all">
                  {formatValue(oldVal)}
                </TableCell>
                <TableCell className="bg-emerald-500/5 px-10 py-8 font-mono text-caption text-primary break-all">
                  {formatValue(newVal)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
