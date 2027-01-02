import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
        <div className="flex items-center gap-6 text-caption text-secondary">
          <span>Rows</span>
          <Select
            value={String(meta.pageSize)}
            onValueChange={(val) => onPageSizeChange(Number(val))}
          >
            <SelectTrigger
              aria-label="Rows per page"
              className="h-28 w-[68px] gap-4 px-8 py-0 text-caption tabular-nums"
            >
              <SelectValue>{String(meta.pageSize)}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end" side="top">
              {pageSizeOptions.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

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
