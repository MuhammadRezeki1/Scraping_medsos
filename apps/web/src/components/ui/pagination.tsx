"use client";

import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  MoreHorizontal,
} from "lucide-react";
import { Button } from "./button";

interface PaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  disabled?: boolean;
  label?: string;
  totalItems?: number;
  itemLabel?: string;
  pageSize?: number;
  pageSizeOptions?: number[];
  onPageSizeChange?: (pageSize: number) => void;
}

function visiblePages(page: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  const pages = new Set([1, totalPages, page - 1, page, page + 1]);
  const ordered = [...pages]
    .filter((item) => item >= 1 && item <= totalPages)
    .sort((a, b) => a - b);
  const result: Array<number | "ellipsis"> = [];
  for (const item of ordered) {
    const previous = result[result.length - 1];
    if (typeof previous === "number" && item - previous > 1) result.push("ellipsis");
    result.push(item);
  }
  return result;
}

export function Pagination({
  page,
  totalPages,
  onPageChange,
  disabled = false,
  label = "Pagination",
  totalItems,
  itemLabel = "data",
  pageSize,
  pageSizeOptions = [10, 20, 50, 100],
  onPageSizeChange,
}: PaginationProps) {
  const normalizedTotal = Math.max(1, totalPages);
  const normalizedPage = Math.min(Math.max(1, page), normalizedTotal);

  return (
    <nav
      aria-label={label}
      className="grid min-h-9 items-center gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
    >
      <div className="flex flex-wrap items-center gap-3">
        {pageSize && onPageSizeChange ? (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>Baris per halaman</span>
            <select
              value={pageSize}
              disabled={disabled}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
            >
              {pageSizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="text-xs text-muted-foreground">
            Halaman {normalizedPage} dari {normalizedTotal}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1">
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="h-8 w-8"
          aria-label="Halaman pertama"
          title="Halaman pertama"
          disabled={disabled || normalizedPage === 1}
          onClick={() => onPageChange(1)}
        >
          <ChevronsLeft className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="h-8 w-8"
          aria-label="Halaman sebelumnya"
          title="Halaman sebelumnya"
          disabled={disabled || normalizedPage === 1}
          onClick={() => onPageChange(normalizedPage - 1)}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        {visiblePages(normalizedPage, normalizedTotal).map((item, index) =>
          item === "ellipsis" ? (
            <span
              key={`ellipsis-${index}`}
              className="flex h-8 w-8 items-center justify-center text-muted-foreground"
              aria-hidden="true"
            >
              <MoreHorizontal className="h-4 w-4" />
            </span>
          ) : (
            <Button
              key={item}
              type="button"
              size="icon"
              variant={item === normalizedPage ? "default" : "outline"}
              className="h-8 w-8 text-xs"
              aria-label={`Halaman ${item}`}
              aria-current={item === normalizedPage ? "page" : undefined}
              disabled={disabled}
              onClick={() => onPageChange(item)}
            >
              {item}
            </Button>
          ),
        )}
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="h-8 w-8"
          aria-label="Halaman berikutnya"
          title="Halaman berikutnya"
          disabled={disabled || normalizedPage === normalizedTotal}
          onClick={() => onPageChange(normalizedPage + 1)}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="h-8 w-8"
          aria-label="Halaman terakhir"
          title="Halaman terakhir"
          disabled={disabled || normalizedPage === normalizedTotal}
          onClick={() => onPageChange(normalizedTotal)}
        >
          <ChevronsRight className="h-4 w-4" />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground lg:text-right">
        {typeof totalItems === "number"
          ? `Halaman ${normalizedPage} dari ${normalizedTotal} | ${totalItems.toLocaleString("id-ID")} ${itemLabel}`
          : `Halaman ${normalizedPage} dari ${normalizedTotal}`}
      </p>
    </nav>
  );
}
