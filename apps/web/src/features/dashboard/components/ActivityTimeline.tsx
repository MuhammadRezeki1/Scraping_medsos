"use client";

import React from "react";
import { motion } from "framer-motion";
import { Clock, ShieldAlert, CheckCircle2, Zap } from "lucide-react";
import { cn } from "../../../lib/utils";

export interface ActivityTimelineItem {
  id: string;
  title: string;
  description: string;
  timestamp: string;
  status: string;
}

export interface ActivityTimelineProps {
  items: ActivityTimelineItem[];
  maxItems?: number;
  className?: string;
}

export function ActivityTimeline({
  items,
  maxItems = 5,
  className,
}: ActivityTimelineProps) {
  const displayItems = items.slice(0, maxItems);

  if (!displayItems || displayItems.length === 0) {
    return (
      <div className="py-8 text-center text-xs font-mono" style={{ color: "var(--text-secondary-token)" }}>
        Belum ada aktivitas operasional logged.
      </div>
    );
  }

  return (
    <div className={cn("space-y-3", className)}>
      {displayItems.map((item, idx) => {
        const isFailed = item.status.toLowerCase().includes("fail") || item.status.toLowerCase().includes("error");
        const isSuccess = item.status.toLowerCase().includes("complet") || item.status.toLowerCase().includes("success");

        return (
          <motion.div
            key={item.id || idx}
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.3, delay: idx * 0.05 }}
            style={{
              backgroundColor: "var(--surface-elevated-card)",
              borderColor: "var(--border-default)",
              transition: "background-color 250ms ease, border-color 250ms ease",
            }}
            className="flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-lg border hover:border-blue-500/40 text-xs gap-2 group"
          >
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 shrink-0">
                {isFailed ? (
                  <ShieldAlert className="h-4 w-4 text-rose-500" />
                ) : isSuccess ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                ) : (
                  <Zap className="h-4 w-4 text-blue-500" />
                )}
              </div>
              <div className="space-y-0.5">
                <p className="font-bold font-mono tracking-tight" style={{ color: "var(--text-primary-token)" }}>
                  {item.title}
                </p>
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-secondary-token)" }}>
                  {item.description}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
              <span
                style={{
                  backgroundColor: "var(--background-secondary)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-secondary-token)",
                }}
                className="flex items-center gap-1 font-mono text-[10px] px-2 py-0.5 rounded border"
              >
                <Clock className="h-3 w-3" />
                {item.timestamp}
              </span>
              <span
                className={cn(
                  "font-mono text-[10px] font-bold px-2 py-0.5 rounded border uppercase",
                  isFailed
                    ? "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                    : isSuccess
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-[#3B82F6]"
                )}
              >
                {item.status}
              </span>
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}
