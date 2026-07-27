"use client";

import { ReactNode } from "react";
import { clsx } from "clsx";

interface GlassPanelProps {
  children: ReactNode;
  className?: string;
  hoverEffect?: boolean;
}

export function GlassPanel({ children, className, hoverEffect = false }: GlassPanelProps) {
  return (
    <div
      className={clsx(
        "rounded-md border border-border/80 bg-card/75 backdrop-blur-md transition-all duration-200",
        hoverEffect && "hover:border-primary/50 hover:shadow-lg hover:shadow-primary/5",
        className
      )}
    >
      {children}
    </div>
  );
}
