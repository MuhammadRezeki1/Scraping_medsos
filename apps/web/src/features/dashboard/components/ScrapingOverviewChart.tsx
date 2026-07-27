"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import type { ScrapingOverviewPlatform } from "../adapters/visualizationAdapter";

/* ── Platform SVG Logo Icons ── */
function TikTokIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path
        d="M19.321 5.562a5.122 5.122 0 0 1-.443-.258 6.228 6.228 0 0 1-1.137-.966c-.849-.971-1.166-1.956-1.282-2.645h.004C16.366 1.12 16.4.744 16.407.75h-3.864v14.943c0 .201 0 .399-.008.595 0 .024-.003.046-.004.073 0 .011 0 .022-.002.033v.008a3.28 3.28 0 0 1-1.62 2.58 3.136 3.136 0 0 1-1.59.42 3.168 3.168 0 0 1-3.168-3.241 3.168 3.168 0 0 1 3.168-3.168c.33 0 .65.054.951.149v-3.95a7.108 7.108 0 0 0-.951-.065A7.035 7.035 0 0 0 3.353 12.3a6.93 6.93 0 0 0-1.17 3.872A6.988 6.988 0 0 0 4.89 21.04a7.036 7.036 0 0 0 4.429 1.568 7.035 7.035 0 0 0 7.035-7.035V8.678a9.585 9.585 0 0 0 5.608 1.796V6.632s-2.038.04-2.641-1.07z"
        fill="#00F2FE"
      />
    </svg>
  );
}

function InstagramIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" stroke="#E1306C" strokeWidth="2" />
      <circle cx="12" cy="12" r="5" stroke="#E1306C" strokeWidth="2" />
      <circle cx="18" cy="6" r="1.5" fill="#E1306C" />
    </svg>
  );
}

function TwitterIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path
        d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
        fill="#1DA1F2"
      />
    </svg>
  );
}

function PlatformIcon({ platform, size = 20 }: { platform: string; size?: number }) {
  switch (platform) {
    case "tiktok":
      return <TikTokIcon size={size} />;
    case "instagram":
      return <InstagramIcon size={size} />;
    case "twitter":
      return <TwitterIcon size={size} />;
    default:
      return null;
  }
}

/* ── Animated Counter ── */
function AnimatedNumber({ value, duration = 1.2 }: { value: number; duration?: number }) {
  const [displayed, setDisplayed] = React.useState(0);

  React.useEffect(() => {
    let startTime: number;
    let raf: number;
    const startVal = 0;

    const step = (timestamp: number) => {
      if (!startTime) startTime = timestamp;
      const progress = Math.min((timestamp - startTime) / (duration * 1000), 1);
      // easeOutExpo
      const eased = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      setDisplayed(Math.round(startVal + (value - startVal) * eased));
      if (progress < 1) raf = requestAnimationFrame(step);
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);

  return <>{displayed.toLocaleString()}</>;
}

/* ── Main Component ── */
export interface ScrapingOverviewChartProps {
  data: ScrapingOverviewPlatform[];
}

export function ScrapingOverviewChart({ data }: ScrapingOverviewChartProps) {
  const [expandedPlatform, setExpandedPlatform] = useState<string | null>(null);

  const totalRecords = data.reduce((sum, p) => sum + p.totalRecords, 0);
  const totalJobs = data.reduce((sum, p) => sum + p.totalJobs, 0);
  const maxRecords = Math.max(...data.map((p) => p.totalRecords), 1);

  const hasData = totalJobs > 0;

  return (
    <div className="space-y-5">
      {/* Summary Stats Row */}
      <div className="grid grid-cols-3 gap-3">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="rounded-lg border border-border bg-muted/30 p-3 text-center"
        >
          <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
            Total Records
          </p>
          <p className="mt-1 text-xl font-bold font-mono text-foreground">
            {hasData ? <AnimatedNumber value={totalRecords} /> : <span className="text-muted-foreground">—</span>}
          </p>
        </motion.div>
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.1 }}
          className="rounded-lg border border-border bg-muted/30 p-3 text-center"
        >
          <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
            Total Jobs
          </p>
          <p className="mt-1 text-xl font-bold font-mono text-foreground">
            {hasData ? <AnimatedNumber value={totalJobs} /> : <span className="text-muted-foreground">—</span>}
          </p>
        </motion.div>
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.2 }}
          className="rounded-lg border border-border bg-muted/30 p-3 text-center"
        >
          <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
            Platforms Active
          </p>
          <p className="mt-1 text-xl font-bold font-mono text-foreground">
            {hasData ? (
              <AnimatedNumber value={data.filter((p) => p.totalJobs > 0).length} />
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
            <span className="text-sm text-muted-foreground font-normal"> / 3</span>
          </p>
        </motion.div>
      </div>

      {/* Platform Bars */}
      <div className="space-y-3">
        {data.map((platform, idx) => {
          const barWidth = hasData && maxRecords > 0 ? (platform.totalRecords / maxRecords) * 100 : 0;
          const isExpanded = expandedPlatform === platform.platform;

          return (
            <motion.div
              key={platform.platform}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.5, delay: idx * 0.12 }}
            >
              <button
                type="button"
                onClick={() =>
                  setExpandedPlatform(isExpanded ? null : platform.platform)
                }
                className="w-full text-left rounded-lg border border-border bg-card hover:bg-accent/10 transition-all duration-300 p-3.5 group cursor-pointer"
              >
                {/* Platform Header */}
                <div className="flex items-center justify-between mb-2.5">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="flex items-center justify-center w-8 h-8 rounded-lg"
                      style={{ backgroundColor: `${platform.color}15` }}
                    >
                      <PlatformIcon platform={platform.platform} size={18} />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-foreground">{platform.displayName}</p>
                      <p className="text-[10px] font-mono text-muted-foreground">
                        {platform.totalJobs > 0
                          ? `${platform.completedJobs} completed · ${platform.totalJobs} total jobs`
                          : "No scraping jobs yet"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <p className="text-lg font-bold font-mono text-foreground">
                        {hasData ? (
                          <AnimatedNumber value={platform.totalRecords} duration={0.8 + idx * 0.2} />
                        ) : (
                          "0"
                        )}
                      </p>
                      <p className="text-[10px] font-mono text-muted-foreground">records</p>
                    </div>
                    {platform.successRate > 0 && (
                      <div
                        className="px-2 py-0.5 rounded text-[10px] font-bold font-mono"
                        style={{
                          backgroundColor: `${platform.successRate >= 80 ? "#10B981" : platform.successRate >= 50 ? "#F59E0B" : "#F43F5E"}20`,
                          color: platform.successRate >= 80 ? "#10B981" : platform.successRate >= 50 ? "#F59E0B" : "#F43F5E",
                        }}
                      >
                        {platform.successRate}%
                      </div>
                    )}
                    <motion.svg
                      animate={{ rotate: isExpanded ? 180 : 0 }}
                      transition={{ duration: 0.25 }}
                      width="16"
                      height="16"
                      viewBox="0 0 16 16"
                      className="text-muted-foreground"
                    >
                      <path d="M4 6l4 4 4-4" stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </motion.svg>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="w-full h-2.5 rounded-full overflow-hidden bg-muted/50">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${barWidth}%` }}
                    transition={{
                      duration: 1.0,
                      delay: idx * 0.15,
                      ease: [0.25, 0.46, 0.45, 0.94],
                    }}
                    className="h-full rounded-full relative"
                    style={{ backgroundColor: platform.color }}
                  >
                    {/* Shimmer effect */}
                    <motion.div
                      className="absolute inset-0 rounded-full"
                      style={{
                        background: `linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.3) 50%, transparent 100%)`,
                      }}
                      animate={{ x: ["-100%", "200%"] }}
                      transition={{
                        duration: 2,
                        delay: 1 + idx * 0.15,
                        repeat: Infinity,
                        repeatDelay: 4,
                        ease: "easeInOut",
                      }}
                    />
                  </motion.div>
                </div>
              </button>

              {/* Expanded Detail Drawer */}
              <AnimatePresence>
                {isExpanded && platform.totalJobs > 0 && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.3, ease: "easeInOut" }}
                    className="overflow-hidden"
                  >
                    <div className="mt-1 ml-10 mr-1 rounded-lg border border-border bg-muted/20 p-3 space-y-2.5">
                      {/* Job Status Grid */}
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-md bg-emerald-500/10 border border-emerald-500/20 p-2">
                          <p className="text-lg font-bold font-mono text-emerald-600 dark:text-emerald-400">
                            {platform.completedJobs}
                          </p>
                          <p className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground">
                            Completed
                          </p>
                        </div>
                        <div className="rounded-md bg-rose-500/10 border border-rose-500/20 p-2">
                          <p className="text-lg font-bold font-mono text-rose-600 dark:text-rose-400">
                            {platform.failedJobs}
                          </p>
                          <p className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground">
                            Failed
                          </p>
                        </div>
                        <div className="rounded-md bg-amber-500/10 border border-amber-500/20 p-2">
                          <p className="text-lg font-bold font-mono text-amber-600 dark:text-amber-400">
                            {platform.runningJobs}
                          </p>
                          <p className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground">
                            Running
                          </p>
                        </div>
                      </div>

                      {/* Query Tags */}
                      {platform.queries.length > 0 && (
                        <div>
                          <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground mb-1.5">
                            Scraped Keywords / Hashtags
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {platform.queries.map((q: string, qi: number) => (
                              <motion.span
                                key={`${q}-${qi}`}
                                initial={{ opacity: 0, scale: 0.8 }}
                                animate={{ opacity: 1, scale: 1 }}
                                transition={{ delay: qi * 0.05 }}
                                className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-medium border border-border bg-background text-foreground"
                              >
                                {q}
                              </motion.span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          );
        })}
      </div>

      {/* Empty State */}
      {!hasData && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5 }}
          className="rounded-lg border border-dashed border-border p-6 text-center"
        >
          <p className="text-xs font-mono text-muted-foreground">
            Belum ada data scraping. Jalankan investigasi untuk mulai mengumpulkan data dari media sosial.
          </p>
        </motion.div>
      )}
    </div>
  );
}
