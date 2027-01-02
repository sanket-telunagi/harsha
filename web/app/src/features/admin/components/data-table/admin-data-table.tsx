import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { PageMeta } from "../../api";
import { AdminCallout } from "../admin-primitives";
import { DataTablePagination } from "./data-table-pagination";

export interface AdminColumn<T> {
  id: string;
  header: string;
  className?: string;
  headerClassName?: string;
  sortKey?: string;
  cell: (row: T) => ReactNode;
}

export interface AdminDataTableProps<T> {
  rows: T[];
  columns: AdminColumn<T>[];
  getRowId: (row: T) => string;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  error?: string | null;
  onRowClick?: (row: T) => void;
  sort?: string;
  onSortChange?: (nextSort: string) => void;
  meta?: PageMeta;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
}

export function AdminDataTable<T>({
  rows,
  columns,
  getRowId,
  loading = false,
  emptyTitle = "No records found",
  emptyDescription = "Try adjusting your search or filter criteria.",
  error = null,
  onRowClick,
  sort,
  onSortChange,
  meta,
  onPageChange,
  onPageSizeChange,
}: AdminDataTableProps<T>) {
  const toggleSort = (sortKey: string) => {
    if (!onSortChange) return;
    const asc = `${sortKey}_asc`;
    const desc = `${sortKey}_desc`;
    onSortChange(sort === asc ? desc : asc);
  };

  return (
    <div className="w-full min-w-0 overflow-hidden rounded-lg border border-line bg-field">
      {error && (
        <div className="border-b border-line p-10">
          <AdminCallout variant="error">{error}</AdminCallout>
        </div>
      )}

      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((col) => {
              const isAsc = col.sortKey && sort === `${col.sortKey}_asc`;
              const isDesc = col.sortKey && sort === `${col.sortKey}_desc`;
              return (
                <TableHead
                  key={col.id}
                  className={cn(
                    "h-36 px-12 text-[12px] font-medium leading-[16px] text-secondary whitespace-nowrap",
                    col.headerClassName,
                  )}
                >
                  {col.sortKey && onSortChange ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(col.sortKey!)}
                      className="inline-flex items-center gap-4 hover:text-primary cursor-pointer"
                    >
                      <span>{col.header}</span>
                      {isAsc ? (
                        <ArrowUp className="size-12 text-primary" />
                      ) : isDesc ? (
                        <ArrowDown className="size-12 text-primary" />
                      ) : (
                        <ArrowUpDown className="size-12 opacity-40" />
                      )}
                    </button>
                  ) : (
                    col.header
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading && rows.length === 0 ? (
            Array.from({ length: 6 }).map((_, idx) => (
              <TableRow key={`sk-${idx}`} className="hover:bg-transparent">
                {columns.map((col) => (
                  <TableCell key={col.id} className="px-12 py-10">
                    <Skeleton className="h-16 w-full max-w-[160px] rounded-md" />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : rows.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns.length} className="px-16 py-40 text-center">
                <div className="flex flex-col items-center gap-4">
                  <span className="text-label-strong text-primary">{emptyTitle}</span>
                  <span className="text-caption text-secondary">{emptyDescription}</span>
                </div>
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow
                key={getRowId(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn(onRowClick && "cursor-pointer")}
              >
                {columns.map((col) => (
                  <TableCell key={col.id} className={cn("px-12 py-10", col.className)}>
                    {col.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      {meta && onPageChange && onPageSizeChange && (
        <DataTablePagination
          meta={meta}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />
      )}
    </div>
  );
}
