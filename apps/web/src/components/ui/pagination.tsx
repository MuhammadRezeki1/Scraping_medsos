"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "./button";

interface PaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  disabled?: boolean;
  label?: string;
}

function visiblePages(page: number, totalPages: number): number[] {
  const first = Math.max(1, Math.min(page - 1, totalPages - 2));
  const last = Math.min(totalPages, Math.max(page + 1, 3));
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

export function Pagination({
  page,
  totalPages,
  onPageChange,
  disabled = false,
  label = "Pagination",
}: PaginationProps) {
  const normalizedTotal = Math.max(1, totalPages);
  const normalizedPage = Math.min(Math.max(1, page), normalizedTotal);

  return (
    <nav
      aria-label={label}
      className="flex min-h-9 flex-wrap items-center justify-between gap-3"
    >
      <p className="text-xs text-muted-foreground">
        Halaman {normalizedPage} dari {normalizedTotal}
      </p>
      <div className="flex items-center gap-1">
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
        {visiblePages(normalizedPage, normalizedTotal).map((item) => (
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
        ))}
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
      </div>
    </nav>
  );
}
