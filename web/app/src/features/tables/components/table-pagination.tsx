import { useEffect, useId, useMemo, useState } from "react";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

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

  const pageItems = useMemo(() => items.slice(startIdx, endIdx), [items, startIdx, endIdx]);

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

function getVisiblePages(page: number, totalPages: number): (number | "ellipsis")[] {
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: (number | "ellipsis")[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(totalPages - 1, page + 1);
  if (start > 2) pages.push("ellipsis");
  for (let p = start; p <= end; p += 1) pages.push(p);
  if (end < totalPages - 1) pages.push("ellipsis");
  pages.push(totalPages);
  return pages;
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
  const selectId = useId();
  if (totalItems === 0) return null;

  const fitSize = getViewportPageSize();
  const isPreset = PAGE_SIZE_OPTIONS.includes(pageSize as (typeof PAGE_SIZE_OPTIONS)[number]);
  const selectValue = isPreset ? String(pageSize) : "fit";
  const visiblePages = getVisiblePages(page, totalPages);

  return (
    <div
      className={cn(
        "flex h-44 shrink-0 items-center justify-between gap-16 border-t border-[var(--notion-border,var(--color-line))] bg-[var(--notion-bg,var(--color-canvas))] px-14 text-[12px] text-secondary select-none",
        className,
      )}
    >
      <div className="flex shrink-0 items-center gap-16">
        <span className="whitespace-nowrap font-mono text-[11.5px] tabular-nums text-secondary">
          {startIdx + 1}–{endIdx} of {totalItems.toLocaleString()}
        </span>
        <Field orientation="horizontal" className="!w-fit shrink-0 !gap-8">
          <FieldLabel
            htmlFor={selectId}
            className="!flex-none whitespace-nowrap text-[12px] font-medium text-primary/90"
          >
            Rows per page
          </FieldLabel>
          <Select
            value={selectValue}
            onValueChange={(val) => {
              if (val === "fit") {
                onPageSizeChange(fitSize);
              } else {
                const parsed = Number(val);
                if (Number.isFinite(parsed) && parsed > 0) onPageSizeChange(parsed);
              }
            }}
          >
            <SelectTrigger
              id={selectId}
              className="!h-28 !w-auto min-w-[78px] shrink-0 !px-10 !py-0 !text-[12px] font-mono"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              <SelectGroup>
                <SelectItem value="fit">Fit ({isPreset ? fitSize : pageSize})</SelectItem>
                {PAGE_SIZE_OPTIONS.map((sz) => (
                  <SelectItem key={sz} value={String(sz)}>
                    {sz}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </div>

      <Pagination className="shrink-0">
        <PaginationContent className="gap-4">
          <PaginationItem>
            <PaginationPrevious
              href="#"
              disabled={page <= 1 || loading}
              onClick={(event) => {
                event.preventDefault();
                onPageChange(Math.max(1, page - 1));
              }}
            />
          </PaginationItem>

          {visiblePages.map((entry, idx) =>
            entry === "ellipsis" ? (
              <PaginationItem key={`ellipsis-${idx}`}>
                <PaginationEllipsis />
              </PaginationItem>
            ) : (
              <PaginationItem key={entry}>
                <PaginationLink
                  href="#"
                  size="icon"
                  isActive={entry === page}
                  disabled={loading}
                  className="tabular-nums"
                  onClick={(event) => {
                    event.preventDefault();
                    onPageChange(entry);
                  }}
                >
                  {entry}
                </PaginationLink>
              </PaginationItem>
            ),
          )}

          <PaginationItem>
            <PaginationNext
              href="#"
              disabled={page >= totalPages || loading}
              onClick={(event) => {
                event.preventDefault();
                onPageChange(Math.min(totalPages, page + 1));
              }}
            />
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  );
}
