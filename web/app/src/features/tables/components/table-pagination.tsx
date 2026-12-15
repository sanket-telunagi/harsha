import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";

export const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export function getViewportPageSize(): number {
  if (typeof window === "undefined") return 15;
  // Reserve ~213px for app bar, toolbar, table header, "+ New row", footer, and pagination bar
  const available = Math.max(260, window.innerHeight - 213);
  return Math.max(8, Math.min(45, Math.ceil(available / 37)));
}

export function usePagination<T>(items: T[], defaultPageSize?: number, resetKey?: string) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => defaultPageSize ?? getViewportPageSize());

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const startIdx = (safePage - 1) * pageSize;
  const endIdx = Math.min(startIdx + pageSize, totalItems);

  const pageItems = useMemo(
    () => items.slice(startIdx, endIdx),
    [items, startIdx, endIdx],
  );

  const handlePageSizeChange = (nextSize: number) => {
    setPageSize(nextSize);
    setPage(1);
  };

  return {
    page: safePage,
    setPage,
    pageSize,
    setPageSize: handlePageSizeChange,
    totalPages,
    totalItems,
    startIdx,
    endIdx,
    pageItems,
  };
}

export interface ControlledPagination {
  page: number;
  pageSize: number;
  totalItems: number;
  loading?: boolean;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

export interface TablePaginationBarProps {
  page: number;
  pageSize: number;
  totalPages: number;
  totalItems: number;
  startIdx: number;
  endIdx: number;
  loading?: boolean;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  className?: string;
}

export function TablePaginationBar({
  page,
  pageSize,
  totalPages,
  totalItems,
  startIdx,
  endIdx,
  loading = false,
  onPageChange,
  onPageSizeChange,
  className,
}: TablePaginationBarProps) {
  if (totalItems === 0) return null;

  const fitSize = getViewportPageSize();
  const isFitActive = !PAGE_SIZE_OPTIONS.includes(pageSize as (typeof PAGE_SIZE_OPTIONS)[number]);

  return (
    <div
      className={cn(
        "flex h-34 shrink-0 items-center justify-between gap-12 border-t border-[var(--notion-border,var(--color-line))] bg-[var(--notion-bg,var(--color-canvas))] px-14 text-[11.5px] text-secondary select-none",
        className,
      )}
    >
      <div className="flex items-center gap-10">
        <span className="font-mono tabular-nums">
          {startIdx + 1}–{endIdx} of {totalItems.toLocaleString()}
        </span>
        <div className="flex items-center gap-4">
          <span className="text-secondary/75">Per page</span>
          <div className="inline-flex items-center gap-1 rounded-md border border-line/70 bg-subtle/60 p-1">
            <button
              type="button"
              onClick={() => onPageSizeChange(fitSize)}
              title={`Fit to screen (${fitSize} rows)`}
              className={cn(
                "rounded px-5 py-1 font-mono text-[10.5px] transition-colors cursor-pointer",
                isFitActive
                  ? "bg-canvas text-primary font-semibold shadow-2xs"
                  : "text-secondary hover:text-primary",
              )}
            >
              Fit ({isFitActive ? pageSize : fitSize})
            </button>
            {PAGE_SIZE_OPTIONS.map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => onPageSizeChange(sz)}
                className={cn(
                  "rounded px-5 py-1 font-mono text-[10.5px] transition-colors cursor-pointer",
                  pageSize === sz
                    ? "bg-canvas text-primary font-semibold shadow-2xs"
                    : "text-secondary hover:text-primary",
                )}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => onPageChange(1)}
          disabled={page <= 1}
          aria-label="First page"
          className="inline-flex size-22 items-center justify-center rounded border border-transparent hover:border-line hover:bg-subtle disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
        >
          <ChevronsLeft className="size-13" />
        </button>
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          aria-label="Previous page"
          className="inline-flex size-22 items-center justify-center rounded border border-transparent hover:border-line hover:bg-subtle disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
        >
          <ChevronLeft className="size-13" />
        </button>
        <span className="px-6 font-mono text-[11px] text-primary tabular-nums">
          {loading ? "Loading..." : `Page ${page} of ${totalPages}`}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
          aria-label="Next page"
          className="inline-flex size-22 items-center justify-center rounded border border-transparent hover:border-line hover:bg-subtle disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
        >
          <ChevronRight className="size-13" />
        </button>
        <button
          type="button"
          onClick={() => onPageChange(totalPages)}
          disabled={page >= totalPages}
          aria-label="Last page"
          className="inline-flex size-22 items-center justify-center rounded border border-transparent hover:border-line hover:bg-subtle disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
        >
          <ChevronsRight className="size-13" />
        </button>
      </div>
    </div>
  );
}
