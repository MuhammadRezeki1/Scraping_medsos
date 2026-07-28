"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Newspaper } from "lucide-react";
import type { PlatformPulseData } from "../adapters/visualizationAdapter";

/* ── Platform Logos ── */
export function PlatformLogo({
  platform,
  size = 20,
  className = "",
}: {
  platform: "instagram" | "tiktok" | "twitter" | "youtube" | string;
  size?: number;
  className?: string;
}) {
  const p = platform.toLowerCase();
  if (p.includes("insta")) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
        <rect x="2" y="2" width="20" height="20" rx="5" stroke="#E1306C" strokeWidth="2.2" />
        <circle cx="12" cy="12" r="5" stroke="#E1306C" strokeWidth="2.2" />
        <circle cx="17.5" cy="6.5" r="1.5" fill="#E1306C" />
      </svg>
    );
  }
  if (p.includes("tik")) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
        <path
          d="M19.321 5.562a5.122 5.122 0 0 1-.443-.258 6.228 6.228 0 0 1-1.137-.966c-.849-.971-1.166-1.956-1.282-2.645h.004C16.366 1.12 16.4.744 16.407.75h-3.864v14.943c0 .201 0 .399-.008.595 0 .024-.003.046-.004.073 0 .011 0 .022-.002.033v.008a3.28 3.28 0 0 1-1.62 2.58 3.136 3.136 0 0 1-1.59.42 3.168 3.168 0 0 1-3.168-3.241 3.168 3.168 0 0 1 3.168-3.168c.33 0 .65.054.951.149v-3.95a7.108 7.108 0 0 0-.951-.065A7.035 7.035 0 0 0 3.353 12.3a6.93 6.93 0 0 0-1.17 3.872A6.988 6.988 0 0 0 4.89 21.04a7.036 7.036 0 0 0 4.429 1.568 7.035 7.035 0 0 0 7.035-7.035V8.678a9.585 9.585 0 0 0 5.608 1.796V6.632s-2.038.04-2.641-1.07z"
          fill="#00F2FE"
        />
      </svg>
    );
  }
  if (p.includes("twit") || p.includes("x")) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
        <path
          d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
          fill="#1DA1F2"
        />
      </svg>
    );
  }
  if (p.includes("you") || p.includes("tube")) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
        <path
          d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814z"
          fill="#FF0000"
        />
        <polygon points="9.545,15.568 15.818,12 9.545,8.432" fill="#FFFFFF" />
      </svg>
    );
  }
  if (p.includes("news")) {
    return <Newspaper width={size} height={size} className={className} />;
  }
  return null;
}

/* ── Animated Count ── */
function AnimatedCounter({ value, duration = 1 }: { value: number; duration?: number }) {
  const [display, setDisplay] = useState(0);
  const displayRef = useRef(0);

  useEffect(() => {
    let startTimestamp: number;
    let animationFrame: number;
    const startValue = displayRef.current;

    const step = (timestamp: number) => {
      if (!startTimestamp) startTimestamp = timestamp;
      const progress = Math.min((timestamp - startTimestamp) / (duration * 1000), 1);
      const eased = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      const nextValue = Math.round(startValue + (value - startValue) * eased);
      displayRef.current = nextValue;
      setDisplay(nextValue);

      if (progress < 1) {
        animationFrame = requestAnimationFrame(step);
      }
    };

    animationFrame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(animationFrame);
  }, [value, duration]);

  return <>{display.toLocaleString()}</>;
}

/* ── Main SocialIntelligencePulse Component ── */
export interface SocialIntelligencePulseProps {
  platforms: PlatformPulseData[];
  autoRotateIntervalMs?: number;
}

export function SocialIntelligencePulse({
  platforms,
  autoRotateIntervalMs = 5000,
}: SocialIntelligencePulseProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [hoveredDataPoint, setHoveredDataPoint] = useState<number | null>(null);

  const defaultPlatform: PlatformPulseData = {
    id: "instagram",
    displayName: "Instagram",
    color: "#E1306C",
    records: 0,
    trend: "+0%",
    activeJobs: 0,
    timeSeries: [],
  };

  const activePlatform = platforms[selectedIdx] || platforms[0] || defaultPlatform;

  // Auto Rotation Timer
  useEffect(() => {
    if (isPaused || platforms.length <= 1) {
      return;
    }

    const intervalTime = 100;
    const increment = (intervalTime / autoRotateIntervalMs) * 100;

    const timer = setInterval(() => {
      setProgress((prev) => {
        if (prev + increment >= 100) {
          setSelectedIdx((current) => (current + 1) % platforms.length);
          return 0;
        }
        return prev + increment;
      });
    }, intervalTime);

    return () => clearInterval(timer);
  }, [isPaused, platforms.length, autoRotateIntervalMs]);

  const handleSelectPlatform = (idx: number) => {
    setSelectedIdx(idx);
    setProgress(0);
  };
  const visibleProgress = isPaused || platforms.length <= 1 ? 0 : progress;

  // SVG Chart Setup
  const timeSeries = activePlatform?.timeSeries || [];
  const maxVal = Math.max(...timeSeries.map((d) => Math.max(d.records, d.jobs)), 1);

  const width = 800;
  const height = 260;
  const paddingX = 45;
  const paddingY = 30;

  const pointsCount = timeSeries.length || 1;
  const stepX = (width - paddingX * 2) / Math.max(pointsCount - 1, 1);

  const makePath = (key: "records" | "jobs") => {
    if (timeSeries.length === 0) return "";
    return timeSeries
      .map((d, i) => {
        const x = paddingX + i * stepX;
        const y = height - paddingY - (d[key] / maxVal) * (height - paddingY * 2);
        return `${i === 0 ? "M" : "L"} ${x} ${y}`;
      })
      .join(" ");
  };

  const makeClosedArea = (key: "records" | "jobs") => {
    const path = makePath(key);
    if (!path) return "";
    const lastX = paddingX + (timeSeries.length - 1) * stepX;
    return `${path} L ${lastX} ${height - paddingY} L ${paddingX} ${height - paddingY} Z`;
  };

  return (
    <div
      className="space-y-4"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      {/* Top Header: Platform Switcher Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
        <div className="flex items-center gap-2">
          {platforms.map((p, idx) => {
            const isSelected = idx === selectedIdx;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectPlatform(idx)}
                className={`relative flex items-center gap-2.5 px-3.5 py-2 rounded-lg text-xs font-mono font-medium transition-all duration-300 ${
                  isSelected
                    ? "bg-accent/15 text-foreground border border-border shadow-sm"
                    : "text-muted-foreground hover:bg-accent/5 hover:text-foreground border border-transparent"
                }`}
              >
                <PlatformLogo platform={p.id} size={18} />
                <span>{p.displayName}</span>

                {isSelected && (
                  <motion.div
                    layoutId="platformActiveTab"
                    className="absolute inset-0 rounded-lg border-2 pointer-events-none"
                    style={{ borderColor: p.color }}
                    transition={{ type: "spring", stiffness: 400, damping: 30 }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Auto Rotate Control & Progress Indicator */}
        <div className="flex items-center gap-3 text-xs font-mono text-muted-foreground">
          <div className="flex items-center gap-1.5 bg-muted/30 px-2.5 py-1 rounded border border-border">
            <span
              className={`h-1.5 w-1.5 rounded-full ${isPaused ? "bg-amber-500" : "bg-emerald-500 animate-pulse"}`}
            />
            <span className="text-[10px] uppercase tracking-wider">
              {isPaused ? "Paused" : `Auto Cycle ${autoRotateIntervalMs / 1000}s`}
            </span>
          </div>

          {!isPaused && (
            <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-100"
                style={{
                  width: `${visibleProgress}%`,
                  backgroundColor: activePlatform.color,
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Primary Intelligence Metrics & Branding Header */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activePlatform.id}
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          transition={{ duration: 0.3 }}
          className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg bg-muted/20 border border-border"
        >
          <div className="flex items-center gap-3.5">
            <div
              className="flex items-center justify-center w-11 h-11 rounded-xl shadow-inner"
              style={{ backgroundColor: `${activePlatform.color}18` }}
            >
              <PlatformLogo platform={activePlatform.id} size={26} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-foreground font-mono">
                  {activePlatform.displayName} Intelligence Stream
                </h3>
                <span
                  className="px-2 py-0.5 rounded text-[10px] font-mono font-bold"
                  style={{
                    backgroundColor: `${activePlatform.color}20`,
                    color: activePlatform.color,
                  }}
                >
                  {activePlatform.activeJobs > 0
                    ? `${activePlatform.activeJobs} ACTIVE JOB`
                    : "IDLE"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground font-mono mt-0.5">
                Telemetri job dan record aktual dari scraping pipeline
              </p>
            </div>
          </div>

          <div className="flex items-center gap-6 font-mono">
            <div className="text-right">
              <p className="text-2xl font-extrabold text-foreground tracking-tight">
                <AnimatedCounter value={activePlatform.records} />
              </p>
              <p className="text-[10px] uppercase text-muted-foreground tracking-widest">
                Scraped Records
              </p>
            </div>

            <div className="text-right">
              <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                {activePlatform.trend}
              </span>
              <p className="text-[10px] uppercase text-muted-foreground tracking-widest mt-1">
                Volume Growth
              </p>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>

      {/* Main Full-Width SVG Animated Area Chart */}
      <div className="relative w-full overflow-hidden rounded-lg bg-card p-2 border border-border/40">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto select-none overflow-visible"
        >
          <defs>
            <linearGradient id={`gradActiveArea-${activePlatform.id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={activePlatform.color} stopOpacity="0.35" />
              <stop offset="100%" stopColor={activePlatform.color} stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="gradSecondaryArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10B981" stopOpacity="0.2" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Horizontal Grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((ratio, i) => {
            const y = paddingY + ratio * (height - paddingY * 2);
            return (
              <line
                key={i}
                x1={paddingX}
                y1={y}
                x2={width - paddingX}
                y2={y}
                stroke="var(--border-default)"
                strokeDasharray="3 3"
                strokeWidth="0.8"
                opacity="0.6"
              />
            );
          })}

          <AnimatePresence mode="wait">
            <motion.g key={activePlatform.id}>
              {/* Area Fills */}
              <motion.path
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4 }}
                d={makeClosedArea("jobs")}
                fill="url(#gradSecondaryArea)"
              />
              <motion.path
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4 }}
                d={makeClosedArea("records")}
                fill={`url(#gradActiveArea-${activePlatform.id})`}
              />

              {/* Chart Stroke Lines */}
              <motion.path
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.6, ease: "easeInOut" }}
                d={makePath("jobs")}
                fill="none"
                stroke="#10B981"
                strokeWidth="2"
                strokeDasharray="4 2"
              />
              <motion.path
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.6, ease: "easeInOut" }}
                d={makePath("records")}
                fill="none"
                stroke={activePlatform.color}
                strokeWidth="3"
              />

              {/* Interactive Data Points */}
              {timeSeries.map((d, i) => {
                const x = paddingX + i * stepX;
                const yRec = height - paddingY - (d.records / maxVal) * (height - paddingY * 2);
                const isHovered = hoveredDataPoint === i;

                return (
                  <g
                    key={i}
                    onMouseEnter={() => setHoveredDataPoint(i)}
                    onMouseLeave={() => setHoveredDataPoint(null)}
                    className="cursor-pointer"
                  >
                    {/* Vertical Highlight Line on Hover */}
                    {isHovered && (
                      <line
                        x1={x}
                        y1={paddingY}
                        x2={x}
                        y2={height - paddingY}
                        stroke={activePlatform.color}
                        strokeDasharray="2 2"
                        strokeWidth="1.5"
                        opacity="0.8"
                      />
                    )}

                    <circle
                      cx={x}
                      cy={yRec}
                      r={isHovered ? 6 : 4}
                      fill={activePlatform.color}
                      stroke="var(--surface-card)"
                      strokeWidth="2"
                      className="transition-all duration-200"
                    />

                    {/* Time Label */}
                    <text
                      x={x}
                      y={height - 8}
                      textAnchor="middle"
                      fill="var(--text-secondary-token)"
                      className="text-[10px] font-mono"
                    >
                      {d.label}
                    </text>
                  </g>
                );
              })}
            </motion.g>
          </AnimatePresence>
        </svg>

        {/* Hover Tooltip Overlay */}
        {hoveredDataPoint !== null && timeSeries[hoveredDataPoint] && (
          <div className="absolute top-4 right-4 bg-popover/90 border border-border p-2.5 rounded-lg shadow-lg backdrop-blur text-xs font-mono space-y-1">
            <p className="font-bold text-foreground">
              {timeSeries[hoveredDataPoint].label} — Telemetry
            </p>
            <div className="flex items-center gap-2 text-muted-foreground">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: activePlatform.color }}
              />
              <span>Records:</span>
              <strong className="text-foreground">{timeSeries[hoveredDataPoint].records}</strong>
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span>Jobs:</span>
              <strong className="text-foreground">{timeSeries[hoveredDataPoint].jobs}</strong>
            </div>
          </div>
        )}
      </div>

      {/* Chart Footer Legend */}
      <div className="flex items-center justify-between text-xs font-mono text-muted-foreground pt-1">
        <div className="flex items-center gap-5">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: activePlatform.color }}
            />
            <span className="text-foreground font-medium">
              {activePlatform.displayName} Records
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            <span>Scraping Jobs</span>
          </div>
        </div>
        <p className="text-[11px]">Updated live from scraping pipeline</p>
      </div>
    </div>
  );
}
