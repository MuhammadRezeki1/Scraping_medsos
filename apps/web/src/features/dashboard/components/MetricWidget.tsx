"use client";

import React from "react";
import { motion } from "framer-motion";
import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import { cn } from "../../../lib/utils";

export interface MetricWidgetProps {
  title: string;
  value: string | number;
  change?: string;
  isPositive?: boolean;
  neutral?: boolean;
  icon?: React.ReactNode;
  sparklineData?: number[];
  className?: string;
}

export function MetricWidget({
  title,
  value,
  change,
  isPositive = true,
  neutral = false,
  icon,
  sparklineData = [35, 50, 42, 68, 85, 74, 90],
  className,
}: MetricWidgetProps) {
  return (
    <div
      style={{
        backgroundColor: "var(--surface-card)",
        borderColor: "var(--border-default)",
        color: "var(--text-primary-token)",
        boxShadow: "var(--card-shadow-token)",
        transition: "background-color 250ms ease, border-color 250ms ease, color 250ms ease, box-shadow 250ms ease",
      }}
      className={cn(
        "rounded-xl border p-4 flex flex-col justify-between relative overflow-hidden group hover:border-blue-500/40",
        className
      )}
    >
      {/* Top Title & Icon */}
      <div className="flex items-center justify-between gap-2 pb-2">
        <span className="text-xs font-semibold font-mono tracking-tight uppercase" style={{ color: "var(--text-secondary-token)" }}>
          {title}
        </span>
        {icon && (
          <div
            style={{
              backgroundColor: "var(--accent-muted-token)",
              color: "var(--accent-primary-token)",
            }}
            className="p-2 rounded-lg border border-transparent group-hover:border-blue-500/30 transition-all"
          >
            {icon}
          </div>
        )}
      </div>

      {/* Main Metric Value & Trend Badge */}
      <div className="flex items-baseline justify-between gap-3 my-1">
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="text-2xl font-bold font-mono tracking-tight"
          style={{ color: "var(--text-primary-token)" }}
        >
          {value}
        </motion.div>

        {change && (
          <div
            className={cn(
              "flex items-center gap-1 text-[11px] font-mono font-bold px-2 py-0.5 rounded border shrink-0",
              neutral
                ? "border-slate-500/30 bg-slate-500/10 text-slate-500"
                : isPositive
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400"
            )}
          >
            {neutral ? (
              <Minus className="h-3 w-3" />
            ) : isPositive ? (
              <TrendingUp className="h-3 w-3" />
            ) : (
              <TrendingDown className="h-3 w-3" />
            )}
            <span>{change}</span>
          </div>
        )}
      </div>

      {/* Sparkline Visual Bar */}
      <div className="mt-2 flex items-end gap-1 h-5 pt-1">
        {sparklineData.map((val, i) => (
          <motion.div
            key={i}
            initial={{ height: 0 }}
            animate={{ height: `${val}%` }}
            transition={{ duration: 0.4, delay: i * 0.05 }}
            style={{
              backgroundColor: i === sparklineData.length - 1 ? "var(--accent-primary-token)" : "var(--border-default)",
            }}
            className="flex-1 rounded-t-sm hover:opacity-80 transition-opacity"
          />
        ))}
      </div>
    </div>
  );
}
