"use client";

import React, { useState, useRef, useCallback } from "react";
import { BrainCircuit, Sparkles } from "lucide-react";
import { InsightCard, InsightCardItem } from "./InsightCard";
import { CarouselNavigation } from "./CarouselNavigation";
import { cn } from "../../lib/utils";

export interface InsightCarouselProps {
  title?: string;
  items: InsightCardItem[];
  metadata?: {
    model?: string;
    generatedAt?: string;
  };
  className?: string;
}

export function InsightCarousel({
  title = "RINGKASAN ANALISIS INTELIJEN",
  items,
  metadata,
  className,
}: InsightCarouselProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const touchEndX = useRef<number | null>(null);

  const total = items.length;

  const handlePrev = useCallback(() => {
    setActiveIndex((prev) => (prev > 0 ? prev - 1 : total - 1));
  }, [total]);

  const handleNext = useCallback(() => {
    setActiveIndex((prev) => (prev < total - 1 ? prev + 1 : 0));
  }, [total]);

  const handleSelect = useCallback((index: number) => {
    setActiveIndex(index);
  }, []);

  /* Mobile Swipe Handlers */
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.targetTouches[0]) {
      touchStartX.current = e.targetTouches[0].clientX;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.targetTouches[0]) {
      touchEndX.current = e.targetTouches[0].clientX;
    }
  };

  const handleTouchEnd = () => {
    if (touchStartX.current === null || touchEndX.current === null) return;
    const diff = touchStartX.current - touchEndX.current;
    if (diff > 50) {
      handleNext();
    } else if (diff < -50) {
      handlePrev();
    }
    touchStartX.current = null;
    touchEndX.current = null;
  };

  if (!items || items.length === 0) return null;

  const currentItemNumber = String(activeIndex + 1).padStart(2, "0");
  const totalItemsNumber = String(total).padStart(2, "0");

  return (
    <div
      role="region"
      aria-label="Intelligence Insight Carousel Deck"
      className={cn(
        "relative w-full rounded-2xl border border-border bg-card p-5 sm:p-7 shadow-sm font-mono select-none overflow-hidden space-y-5 transition-colors duration-300",
        className
      )}
    >
      {/* ── Top Intelligence Header Bar ─────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border/70">
        <div className="flex items-center gap-2.5">
          <BrainCircuit className="h-5 w-5 text-primary animate-pulse" />
          <h2 className="text-sm font-extrabold tracking-wide uppercase text-foreground">
            {title}
          </h2>
          <span className="font-mono text-[10px] font-extrabold px-2 py-0.5 rounded border border-primary/30 bg-primary/10 text-primary">
            {currentItemNumber} OF {totalItemsNumber} CARDS
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          <span>
            AI ANALYSIS:{" "}
            <strong className="text-foreground">
              {metadata?.model || "Model provider"}
            </strong>
          </span>
        </div>
      </div>

      {/* ── Permanent Intelligence Card Stack Container ──────────────── */}
      <div
        className="relative flex items-center justify-center py-4 overflow-visible"
        style={{ minHeight: 460 }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        {items.map((item, idx) => {
          let offset = idx - activeIndex;

          // Wrap around logic for preview indexing
          if (offset < -1 && activeIndex === total - 1 && idx === 0) offset = 1;
          if (offset > 1 && activeIndex === 0 && idx === total - 1) offset = -1;

          const isActive = offset === 0;
          const isPrev = offset === -1;
          const isNext = offset === 1;

          // Render cards (3 cards always exist in preview or active mode)
          if (!isActive && !isPrev && !isNext) return null;

          return (
            <InsightCard
              key={item.id || `card-${idx}`}
              item={item}
              index={idx}
              total={total}
              isActive={isActive}
              isPrev={isPrev}
              isNext={isNext}
              onClick={() => handleSelect(idx)}
            />
          );
        })}
      </div>

      {/* ── Bottom Carousel Navigation Controls ──────────────────────── */}
      <CarouselNavigation
        total={total}
        activeIndex={activeIndex}
        onPrev={handlePrev}
        onNext={handleNext}
        onSelect={handleSelect}
      />
    </div>
  );
}
