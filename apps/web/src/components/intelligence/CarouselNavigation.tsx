"use client";

import React, { useEffect } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";

export interface CarouselNavigationProps {
  total: number;
  activeIndex: number;
  onPrev: () => void;
  onNext: () => void;
  onSelect: (index: number) => void;
}

export function CarouselNavigation({
  total,
  activeIndex,
  onPrev,
  onNext,
  onSelect,
}: CarouselNavigationProps) {
  /* Keyboard navigation support */
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        onPrev();
      } else if (e.key === "ArrowRight") {
        onNext();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onPrev, onNext]);

  return (
    <div className="flex items-center justify-between pt-4 border-t border-border/70 font-mono select-none">
      {/* Keyboard Hint */}
      <span className="text-[11px] text-muted-foreground hidden sm:inline-block">
        Gunakan ← → panah keyboard untuk berpindah
      </span>

      {/* Navigation Controls */}
      <div className="flex items-center gap-3 mx-auto sm:mx-0">
        {/* Previous Button */}
        <Button
          size="sm"
          variant="outline"
          onClick={onPrev}
          aria-label="Previous insight card"
          className="h-8 px-3 gap-1 text-xs font-bold font-mono cursor-pointer hover:bg-primary/10 hover:text-primary transition-all"
        >
          <ChevronLeft className="h-4 w-4" />
          <span className="hidden xs:inline">Previous</span>
        </Button>

        {/* Dots Indicator */}
        <div className="flex items-center gap-2">
          {Array.from({ length: total }, (_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => onSelect(idx)}
              aria-label={`Go to slide ${idx + 1}`}
              className={cn(
                "h-2.5 rounded-full transition-all duration-300 cursor-pointer",
                activeIndex === idx
                  ? "w-8 bg-primary shadow-sm"
                  : "w-2.5 bg-muted-foreground/30 hover:bg-muted-foreground/60"
              )}
            />
          ))}
        </div>

        {/* Next Button */}
        <Button
          size="sm"
          variant="outline"
          onClick={onNext}
          aria-label="Next insight card"
          className="h-8 px-3 gap-1 text-xs font-bold font-mono cursor-pointer hover:bg-primary/10 hover:text-primary transition-all"
        >
          <span className="hidden xs:inline">Next</span>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
