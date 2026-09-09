"use client";

import React, { useId, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { SentimentDistribution } from "../adapters/visualizationAdapter";

export interface SentimentIntelligencePanelProps {
  data: SentimentDistribution[];
  summary?: string | undefined;
}

export function SentimentIntelligencePanel({
  data = [],
  summary,
}: SentimentIntelligencePanelProps) {
  const prefersReducedMotion = useReducedMotion();
  const chartTitleId = useId();
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const totalVal = data.reduce((acc, curr) => acc + curr.value, 0) || 1;
  const segments = data.map((item, index) => {
    const strokeLength = (item.value / totalVal) * 283;
    const previousLength = data
      .slice(0, index)
      .reduce((total, previous) => total + (previous.value / totalVal) * 283, 0);

    return {
      ...item,
      strokeLength,
      strokeDashoffset: -previousLength,
    };
  });

  const defaultSummary =
    "Sentimen umum mayoritas berada pada kategori Kritis-Ambigu dengan perhatian khusus pada akuntabilitas anggaran MBG dan tata kelola program BGN.";
  const activeItem = data.find((item) => item.category === activeCategory);

  return (
    <div className="space-y-4">
      {/* Upper Grid: Large Donut Chart + Horizontal Bar Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center py-1">
        {/* Left Col: Large Animated Donut Chart (5 cols) */}
        <div className="md:col-span-5 flex flex-col items-center justify-center">
          <div
            className="relative flex h-48 w-48 shrink-0 items-center justify-center sm:h-52 sm:w-52"
            data-sentiment-chart="enhanced"
          >
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute inset-1 rounded-full border"
              style={{ borderColor: activeItem?.color ?? "rgba(59, 130, 246, 0.2)" }}
              animate={
                prefersReducedMotion
                  ? { opacity: 0.18, scale: 1 }
                  : { opacity: [0.18, 0.42, 0.18], scale: [0.98, 1.035, 0.98] }
              }
              transition={{ duration: 10, repeat: Infinity, ease: "easeInOut" }}
            />
            <svg
              viewBox="0 0 100 100"
              className="h-full w-full -rotate-90 transform overflow-visible"
              role="img"
              aria-labelledby={chartTitleId}
            >
              <title id={chartTitleId}>Distribusi sentimen publik</title>
              <circle
                cx="50"
                cy="50"
                r="38"
                fill="none"
                stroke="currentColor"
                strokeWidth="13"
                className="text-muted/60"
              />
              {segments.map((item, i) => {
                const isActive = activeCategory === item.category;
                const isDimmed = activeCategory !== null && !isActive;
                return (
                  <motion.circle
                    key={item.category}
                    cx="50"
                    cy="50"
                    r="38"
                    fill="none"
                    stroke={item.color}
                    strokeLinecap="butt"
                    strokeDashoffset={item.strokeDashoffset}
                    tabIndex={0}
                    aria-label={`${item.category}: ${item.value} item, ${item.percentage}%`}
                    initial={prefersReducedMotion ? false : { strokeDasharray: "0 283" }}
                    animate={{
                      strokeDasharray: `${item.strokeLength} 283`,
                      strokeWidth: isActive ? 16 : 13,
                      opacity: isDimmed ? 0.32 : 1,
                    }}
                    transition={{
                      duration: prefersReducedMotion ? 0 : 0.85,
                      delay: prefersReducedMotion ? 0 : i * 0.12,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    onHoverStart={() => setActiveCategory(item.category)}
                    onHoverEnd={() => setActiveCategory(null)}
                    onFocus={() => setActiveCategory(item.category)}
                    onBlur={() => setActiveCategory(null)}
                    className="cursor-pointer outline-none transition-[filter] focus-visible:drop-shadow-[0_0_5px_currentColor]"
                    style={{ filter: isActive ? `drop-shadow(0 0 5px ${item.color})` : "none" }}
                  />
                );
              })}
            </svg>
            <div className="absolute flex flex-col items-center justify-center text-center">
              <span
                className="max-w-24 truncate font-mono text-2xl font-bold text-foreground"
                style={{ color: activeItem?.color }}
              >
                {activeItem ? `${activeItem.percentage}%` : totalVal}
              </span>
              <span className="text-[10px] font-mono tracking-widest text-muted-foreground uppercase">
                {activeItem ? activeItem.category : "TOTAL REKAP"}
              </span>
            </div>
          </div>
        </div>

        {/* Right Col: Category Breakdown Bars (7 cols) */}
        <div className="md:col-span-7 space-y-3.5 w-full">
          {data.map((item, i) => (
            <motion.button
              key={item.category}
              type="button"
              aria-label={`Sorot ${item.category}: ${item.value} item (${item.percentage}%)`}
              onMouseEnter={() => setActiveCategory(item.category)}
              onMouseLeave={() => setActiveCategory(null)}
              onFocus={() => setActiveCategory(item.category)}
              onBlur={() => setActiveCategory(null)}
              animate={{ opacity: activeCategory && activeCategory !== item.category ? 0.5 : 1 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
              className="block w-full space-y-1.5 rounded-md p-1 text-left font-mono outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-2 text-foreground">
                  <span
                    className="h-2.5 w-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                  {item.category}
                </span>
                <span className="text-muted-foreground text-xs">
                  <strong className="text-foreground">{item.value}</strong> items ({item.percentage}
                  %)
                </span>
              </div>

              {/* Progress Bar Container */}
              <div className="w-full h-3.5 rounded-full overflow-hidden bg-muted/50 p-0.5 border border-border/40">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${item.percentage}%` }}
                  transition={{
                    duration: prefersReducedMotion ? 0 : 0.55,
                    delay: prefersReducedMotion ? 0 : i * 0.1,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="h-full rounded-full"
                  style={{
                    backgroundColor: item.color,
                    boxShadow:
                      activeCategory === item.category ? `0 0 10px ${item.color}80` : "none",
                  }}
                />
              </div>
            </motion.button>
          ))}
        </div>
      </div>

      {/* Bottom AI Summary Box */}
      <div className="rounded-lg border border-border bg-muted/30 p-3.5 font-mono text-xs space-y-1">
        <p className="text-[10px] uppercase tracking-widest font-bold text-muted-foreground flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-blue-500 animate-pulse" />
          AI Sentiment Intelligence Summary
        </p>
        <p className="text-foreground leading-relaxed text-xs pt-1">{summary || defaultSummary}</p>
      </div>
    </div>
  );
}
