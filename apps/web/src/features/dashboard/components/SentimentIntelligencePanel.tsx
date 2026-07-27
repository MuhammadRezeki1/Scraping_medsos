"use client";

import React from "react";
import { motion } from "framer-motion";
import type { SentimentDistribution } from "../adapters/visualizationAdapter";

export interface SentimentIntelligencePanelProps {
  data: SentimentDistribution[];
  summary?: string | undefined;
}

export function SentimentIntelligencePanel({
  data = [],
  summary,
}: SentimentIntelligencePanelProps) {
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

  return (
    <div className="space-y-4">
      {/* Upper Grid: Large Donut Chart + Horizontal Bar Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center py-1">
        {/* Left Col: Large Animated Donut Chart (5 cols) */}
        <div className="md:col-span-5 flex flex-col items-center justify-center">
          <div className="relative w-48 h-48 sm:w-52 sm:h-52 flex items-center justify-center shrink-0">
            <svg viewBox="0 0 100 100" className="w-full h-full transform -rotate-90">
              {segments.map((item, i) => (
                <motion.circle
                  key={item.category}
                  cx="50"
                  cy="50"
                  r="38"
                  fill="none"
                  stroke={item.color}
                  strokeWidth="13"
                  strokeDasharray={`${item.strokeLength} 283`}
                  strokeDashoffset={item.strokeDashoffset}
                  initial={{ strokeDasharray: "0 283" }}
                  animate={{ strokeDasharray: `${item.strokeLength} 283` }}
                  transition={{
                    duration: 1.2,
                    delay: i * 0.2,
                    ease: [0.25, 0.46, 0.45, 0.94],
                  }}
                  className="transition-all hover:opacity-85 cursor-pointer"
                />
              ))}
            </svg>
            <div className="absolute flex flex-col items-center justify-center text-center">
              <span className="text-2xl font-bold font-mono text-foreground">
                {totalVal}
              </span>
              <span className="text-[10px] font-mono tracking-widest text-muted-foreground uppercase">
                TOTAL REKAP
              </span>
            </div>
          </div>
        </div>

        {/* Right Col: Category Breakdown Bars (7 cols) */}
        <div className="md:col-span-7 space-y-3.5 w-full">
          {data.map((item, i) => (
            <div key={item.category} className="space-y-1.5 font-mono">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-2 text-foreground">
                  <span
                    className="h-2.5 w-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                  {item.category}
                </span>
                <span className="text-muted-foreground text-xs">
                  <strong className="text-foreground">{item.value}</strong> items ({item.percentage}%)
                </span>
              </div>

              {/* Progress Bar Container */}
              <div className="w-full h-3.5 rounded-full overflow-hidden bg-muted/50 p-0.5 border border-border/40">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${item.percentage}%` }}
                  transition={{ duration: 0.8, delay: i * 0.15, ease: "easeOut" }}
                  className="h-full rounded-full"
                  style={{ backgroundColor: item.color }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom AI Summary Box */}
      <div className="rounded-lg border border-border bg-muted/30 p-3.5 font-mono text-xs space-y-1">
        <p className="text-[10px] uppercase tracking-widest font-bold text-muted-foreground flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-blue-500 animate-pulse" />
          AI Sentiment Intelligence Summary
        </p>
        <p className="text-foreground leading-relaxed text-xs pt-1">
          {summary || defaultSummary}
        </p>
      </div>
    </div>
  );
}
