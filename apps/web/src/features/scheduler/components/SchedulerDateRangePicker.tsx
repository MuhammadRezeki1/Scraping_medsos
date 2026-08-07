"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";

const WEEK_DAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

function parseDateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year!, month! - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateValue(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(
    value.getDate(),
  ).padStart(2, "0")}`;
}

function formatDate(value: string) {
  const date = parseDateOnly(value);
  return date
    ? new Intl.DateTimeFormat("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(date)
    : "Pilih tanggal";
}

export function SchedulerDateRangePicker({
  from,
  to,
  max,
  onApply,
}: {
  from: string;
  to: string;
  max: string;
  onApply: (range: { from: string; to: string }) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [selectingEnd, setSelectingEnd] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const selected = parseDateOnly(to) ?? new Date();
    return new Date(selected.getFullYear(), selected.getMonth(), 1);
  });

  useEffect(() => {
    const closeWhenOutside = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", closeWhenOutside);
    return () => document.removeEventListener("mousedown", closeWhenOutside);
  }, []);

  const days = useMemo(() => {
    const year = visibleMonth.getFullYear();
    const month = visibleMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const leading = (firstDay.getDay() + 6) % 7;
    const count = new Date(year, month + 1, 0).getDate();
    return [
      ...Array.from({ length: leading }, () => null),
      ...Array.from({ length: count }, (_, index) => new Date(year, month, index + 1)),
    ];
  }, [visibleMonth]);

  const openCalendar = () => {
    setDraftFrom(from);
    setDraftTo(to);
    setSelectingEnd(false);
    const selected = parseDateOnly(to) ?? new Date();
    setVisibleMonth(new Date(selected.getFullYear(), selected.getMonth(), 1));
    setOpen((current) => !current);
  };

  const chooseDate = (value: string) => {
    if (!selectingEnd) {
      setDraftFrom(value);
      setDraftTo("");
      setSelectingEnd(true);
      return;
    }
    if (value < draftFrom) {
      setDraftFrom(value);
      setDraftTo("");
      return;
    }
    setDraftTo(value);
    setSelectingEnd(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openCalendar}
        className="flex min-h-12 w-full items-center gap-3 rounded-lg border border-input bg-background px-3 text-left transition-colors hover:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CalendarDays className="h-4 w-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Rentang tanggal
          </span>
          <span className="block truncate text-xs font-semibold text-foreground">
            {formatDate(from)} — {formatDate(to)}
          </span>
        </span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Pilih rentang tanggal sumber"
          className="absolute right-0 z-50 mt-2 w-[310px] rounded-xl border border-primary/30 bg-popover p-3 text-popover-foreground shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              aria-label="Bulan sebelumnya"
              onClick={() =>
                setVisibleMonth(
                  new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1),
                )
              }
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <p className="text-sm font-bold capitalize">
              {new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric" }).format(
                visibleMonth,
              )}
            </p>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              aria-label="Bulan berikutnya"
              disabled={
                dateValue(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1)) >
                max.slice(0, 8) + "01"
              }
              onClick={() =>
                setVisibleMonth(
                  new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1),
                )
              }
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEK_DAYS.map((day) => (
              <span key={day} className="py-1 text-[10px] font-bold text-muted-foreground">
                {day}
              </span>
            ))}
            {days.map((date, index) => {
              if (!date) return <span key={`empty-${index}`} />;
              const value = dateValue(date);
              const disabled = value > max;
              const isEdge = value === draftFrom || value === draftTo;
              const isInRange = Boolean(
                draftFrom && draftTo && value > draftFrom && value < draftTo,
              );
              return (
                <button
                  key={value}
                  type="button"
                  disabled={disabled}
                  aria-label={formatDate(value)}
                  onClick={() => chooseDate(value)}
                  className={`h-9 rounded-md text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-25 ${
                    isEdge
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : isInRange
                        ? "bg-primary/15 text-primary"
                        : "hover:bg-accent hover:text-accent-foreground"
                  }`}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>

          <div className="mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[11px]">
            <p className="font-semibold text-foreground">
              {draftFrom ? formatDate(draftFrom) : "Pilih tanggal mulai"} —{" "}
              {draftTo ? formatDate(draftTo) : "pilih tanggal selesai"}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              {selectingEnd
                ? "Sekarang pilih tanggal selesai."
                : "Klik tanggal untuk mulai memilih ulang."}
            </p>
          </div>

          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Batal
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!draftFrom || !draftTo || draftFrom > draftTo}
              onClick={() => {
                onApply({ from: draftFrom, to: draftTo });
                setOpen(false);
              }}
            >
              Terapkan
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
