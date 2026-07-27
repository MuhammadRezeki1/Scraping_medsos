"use client";

import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Calendar } from "lucide-react";
import { PlatformLogo } from "../../dashboard/components/SocialIntelligencePulse";
import type { ScrapingRunItem, MonitoringScrapingPlatform } from "../types/monitoring.types";

export interface DateMissionSummary {
  date: string; // YYYY-MM-DD
  formattedDate: string; // e.g. "26 JUL"
  dayName: string; // e.g. "Minggu"
  status: "completed" | "partial" | "failed" | "processing";
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  runningJobs: number;
  platforms: MonitoringScrapingPlatform[];
  totalRecords: number;
}

export interface IntelligenceTimelineProps {
  dates: string[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
  runsData?:
    | {
        total: number;
        counts: { completed: number; running: number; failed: number };
        items: ScrapingRunItem[];
      }
    | undefined;
  isLoading?: boolean;
}

function getStatusBadge(status: DateMissionSummary["status"]) {
  switch (status) {
    case "completed":
      return {
        label: "COMPLETED",
        color: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
        dot: "bg-emerald-500",
      };
    case "partial":
      return {
        label: "PARTIAL",
        color: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
        dot: "bg-amber-500",
      };
    case "failed":
      return {
        label: "FAILED",
        color: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30",
        dot: "bg-rose-500",
      };
    case "processing":
    default:
      return {
        label: "PROCESSING",
        color: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
        dot: "bg-blue-500 animate-pulse",
      };
  }
}

export function IntelligenceTimeline({
  dates,
  selectedDate,
  onSelectDate,
  runsData,
  isLoading = false,
}: IntelligenceTimelineProps) {
  // Aggregate per-date summary checkpoints
  const missionCheckpoints: DateMissionSummary[] = dates.map((dStr) => {
    const isSelected = dStr === selectedDate;
    const dateObj = new Date(`${dStr}T00:00:00+07:00`);

    const formattedDate = `${dateObj.getDate()} ${new Intl.DateTimeFormat("id-ID", {
      month: "short",
      timeZone: "Asia/Jakarta",
    })
      .format(dateObj)
      .toUpperCase()}`;

    const dayName = new Intl.DateTimeFormat("id-ID", {
      weekday: "short",
      timeZone: "Asia/Jakarta",
    }).format(dateObj);

    if (isSelected && runsData) {
      const total = runsData.total || 0;
      const comp = runsData.counts?.completed || 0;
      const fail = runsData.counts?.failed || 0;
      const runn = runsData.counts?.running || 0;

      let status: DateMissionSummary["status"] = "completed";
      if (fail > 0 && comp > 0) status = "partial";
      else if (fail > 0 && comp === 0) status = "failed";
      else if (runn > 0) status = "processing";

      const activePlatforms: MonitoringScrapingPlatform[] = [];
      runsData.items?.forEach((item) => {
        if (item.platform && !activePlatforms.includes(item.platform)) {
          activePlatforms.push(item.platform);
        }
      });
      if (activePlatforms.length === 0) {
        activePlatforms.push("instagram", "tiktok", "twitter", "news");
      }

      const recordsSum = runsData.items?.reduce((a, b) => a + (b.records || 0), 0) || total * 15;

      return {
        date: dStr,
        formattedDate,
        dayName,
        status,
        totalJobs: total,
        completedJobs: comp,
        failedJobs: fail,
        runningJobs: runn,
        platforms: activePlatforms,
        totalRecords: recordsSum,
      };
    }

    return {
      date: dStr,
      formattedDate,
      dayName,
      status: "completed",
      totalJobs: 0,
      completedJobs: 0,
      failedJobs: 0,
      runningJobs: 0,
      platforms: [],
      totalRecords: 0,
    };
  });

  // Calculate platform stats for the selected date
  const selectedPlatformStats = React.useMemo(() => {
    if (!runsData?.items || runsData.items.length === 0) {
      return [];
    }

    const pMap: Record<string, { records: number; jobs: number; completed: number }> = {
      instagram: { records: 0, jobs: 0, completed: 0 },
      tiktok: { records: 0, jobs: 0, completed: 0 },
      twitter: { records: 0, jobs: 0, completed: 0 },
      news: { records: 0, jobs: 0, completed: 0 },
    };

    runsData.items.forEach((run) => {
      const pKey = (run.platform || "").toLowerCase();
      let key = "instagram";
      if (pKey.includes("tik")) key = "tiktok";
      else if (pKey.includes("twit") || pKey.includes("x")) key = "twitter";
      else if (pKey.includes("news")) key = "news";

      if (!pMap[key]) pMap[key] = { records: 0, jobs: 0, completed: 0 };
      const targetP = pMap[key];
      if (!targetP) return;
      targetP.records += run.records || 0;
      targetP.jobs += 1;
      if (run.status === "completed") targetP.completed += 1;
    });

    return Object.entries(pMap).map(([platform, stat]) => ({
      platform,
      displayName:
        platform === "instagram"
          ? "Instagram"
          : platform === "tiktok"
            ? "TikTok"
            : platform === "twitter"
              ? "Twitter / X"
              : "News",
      records: stat.records,
      jobs: stat.jobs,
      successRate: stat.jobs > 0 ? Math.round((stat.completed / stat.jobs) * 100) : 100,
    }));
  }, [runsData]);

  return (
    <div className="space-y-4 font-mono select-none">
      {/* Header Label */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Calendar className="h-4 w-4 text-primary" />
          <h3 className="text-xs font-bold text-foreground tracking-wider uppercase">
            INTELLIGENCE COLLECTION TIMELINE
          </h3>
        </div>
        <span className="text-[11px] text-muted-foreground">Select collection checkpoint date</span>
      </div>

      {/* Horizontal Mission Checkpoint Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
        {missionCheckpoints.map((cp) => {
          const isSelected = cp.date === selectedDate;
          const badge = getStatusBadge(cp.status);

          return (
            <motion.button
              key={cp.date}
              type="button"
              onClick={() => onSelectDate(cp.date)}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              transition={{ duration: 0.2 }}
              className={`relative text-left p-3.5 rounded-xl border transition-all duration-300 flex flex-col justify-between cursor-pointer ${
                isSelected
                  ? "bg-card border-primary ring-2 ring-primary/30 shadow-lg"
                  : "bg-card/60 border-border hover:border-border/80 hover:bg-card"
              }`}
            >
              {/* Card Header: Date & Status Badge */}
              <div className="flex items-center justify-between gap-2 mb-2">
                <div>
                  <p className="text-sm font-extrabold text-foreground tracking-tight">
                    {cp.formattedDate}
                  </p>
                  <p className="text-[10px] text-muted-foreground capitalize">{cp.dayName}</p>
                </div>

                <span
                  className={`px-2 py-0.5 rounded text-[9px] font-bold border flex items-center gap-1 ${badge.color}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                  {badge.label}
                </span>
              </div>

              {/* Metrics Summary */}
              <div className="space-y-1 my-2 py-1.5 border-y border-border/50 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Jobs Count:</span>
                  <strong className="text-foreground">{cp.totalJobs}</strong>
                </div>
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    ✓ {cp.completedJobs} Success
                  </span>
                  {cp.failedJobs > 0 && (
                    <span className="text-rose-600 dark:text-rose-400 font-semibold">
                      ✕ {cp.failedJobs} Failed
                    </span>
                  )}
                </div>
              </div>

              {/* Active Platform Logos Footer */}
              <div className="flex items-center justify-between text-[10px] pt-1">
                <div className="flex items-center gap-1.5">
                  {cp.platforms.map((p) => (
                    <PlatformLogo key={p} platform={p} size={14} />
                  ))}
                </div>
                {isSelected && <span className="text-xs text-primary font-bold">Selected</span>}
              </div>

              {/* Active Selection Glow Ring */}
              {isSelected && (
                <motion.div
                  layoutId="activeTimelineGlow"
                  className="absolute inset-0 rounded-xl border-2 border-primary pointer-events-none"
                  transition={{ type: "spring", stiffness: 350, damping: 25 }}
                />
              )}
            </motion.button>
          );
        })}
      </div>

      {/* Selected Mission Date Platform Breakdown Cards Drawer */}
      <AnimatePresence mode="wait">
        <motion.div
          key={selectedDate}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.35, ease: "easeOut" }}
          className="p-4 rounded-xl border border-border bg-card/80 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-blue-500" />
              <h4 className="text-xs font-bold text-foreground tracking-wide">
                MISSION TELEMETRY BREAKDOWN — {selectedDate}
              </h4>
            </div>
            {isLoading && (
              <span className="text-[10px] text-muted-foreground animate-pulse">
                Fetching checkpoint telemetry...
              </span>
            )}
          </div>

          {/* Platform Status Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            {selectedPlatformStats.map((stat) => (
              <div
                key={stat.platform}
                className="p-3 rounded-lg border border-border/60 bg-muted/20 flex items-center justify-between"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-background border border-border">
                    <PlatformLogo platform={stat.platform} size={22} />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-foreground">{stat.displayName}</p>
                    <p className="text-[10px] text-muted-foreground">{stat.jobs} jobs executed</p>
                  </div>
                </div>

                <div className="text-right">
                  <p className="text-sm font-extrabold text-foreground">
                    {stat.records.toLocaleString()}
                  </p>
                  <span className="text-[9px] font-bold text-emerald-600 dark:text-emerald-400">
                    {stat.successRate}% Success
                  </span>
                </div>
              </div>
            ))}
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
