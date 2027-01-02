import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PageMeta } from "../../api";

export interface DataTablePaginationProps {
  meta: PageMeta;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  pageSizeOptions?: number[];
}

export function DataTablePagination({
  meta,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [20, 25, 50, 100],
}: DataTablePaginationProps) {
  const start = meta.total === 0 ? 0 : (meta.page - 1) * meta.pageSize + 1;
  const end = Math.min(meta.page * meta.pageSize, meta.total);

  return (
    <div className="flex flex-col items-start justify-between gap-10 border-t border-line bg-field px-14 py-10 sm:flex-row sm:items-center">
      <span className="text-caption text-secondary tabular-nums">
        {meta.total === 0
          ? "No results"
          : `Showing ${start.toLocaleString()}–${end.toLocaleString()} of ${meta.total.toLocaleString()}`}
      </span>

      <div className="flex flex-wrap items-center gap-12">
        <label className="flex items-center gap-6 text-caption text-secondary">
          <span>Rows</span>
          <select
            value={meta.pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="h-28 rounded-md border border-line-strong bg-field px-8 text-caption text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus"
          >
            {pageSizeOptions.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>

        <span className="text-caption text-secondary tabular-nums">
          Page {meta.page} of {meta.totalPages}
        </span>

        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="icon"
            aria-label="First page"
            disabled={meta.page <= 1}
            onClick={() => onPageChange(1)}
          >
            <ChevronsLeft className="size-14" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous page"
            disabled={meta.page <= 1}
            onClick={() => onPageChange(meta.page - 1)}
          >
            <ChevronLeft className="size-14" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Next page"
            disabled={meta.page >= meta.totalPages}
            onClick={() => onPageChange(meta.page + 1)}
          >
            <ChevronRight className="size-14" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Last page"
            disabled={meta.page >= meta.totalPages}
            onClick={() => onPageChange(meta.totalPages)}
          >
            <ChevronsRight className="size-14" />
          </Button>
        </div>
      </div>
    </div>
  );
}
