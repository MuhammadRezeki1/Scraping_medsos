"use client";

import React from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Lightbulb,
  Sparkles,
} from "lucide-react";
import { cn } from "../../lib/utils";

export interface InsightCardItem {
  id?: string;
  type: "issue" | "finding" | "recommendation" | string;
  title: string;
  category?: string;
  badgeText?: string;
  badgeTone?: "critical" | "warning" | "info" | "success" | string;
  content: string[];
}

export interface InsightCardProps {
  item: InsightCardItem;
  index: number;
  total: number;
  isActive: boolean;
  isPrev: boolean;
  isNext: boolean;
  onClick: () => void;
}

/** Utility to highlight numbers and uppercase acronyms for tactical reading */
function renderFormattedText(text: string) {
  const parts = text.split(/(\b[A-Z]{2,}\b|\b\d+(?:[.,]\d+)?%?)/g);
  return parts.map((part, i) => {
    if (/^\d+(?:[.,]\d+)?%?$/.test(part)) {
      return (
        <span
          key={i}
          className="font-mono font-bold text-primary"
        >
          {part}
        </span>
      );
    }
    if (
      /^[A-Z]{2,}$/.test(part) &&
      !["SOP", "DAN", "ADA", "DARI", "YANG", "INI", "ITU"].includes(part)
    ) {
      return (
        <span
          key={i}
          className="font-semibold underline underline-offset-2 decoration-primary text-foreground"
        >
          {part}
        </span>
      );
    }
    return part;
  });
}

function getBadgeIcon(tone?: string) {
  if (tone === "critical") return <AlertTriangle className="h-3 w-3 text-rose-500" />;
  if (tone === "warning") return <Lightbulb className="h-3 w-3 text-amber-500" />;
  if (tone === "success") return <CheckCircle2 className="h-3 w-3 text-emerald-500" />;
  return <Sparkles className="h-3 w-3 text-blue-500" />;
}

function getBadgeStyle(tone?: string) {
  if (tone === "critical") return "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30";
  if (tone === "warning") return "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30";
  if (tone === "success") return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30";
  return "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30";
}

export function InsightCard({
  item,
  index,
  total: _total,
  isActive,
  isPrev,
  isNext: _isNext,
  onClick,
}: InsightCardProps) {
  const categoryName =
    item.category ||
    (item.type === "issue"
      ? "Identifikasi Risiko & Kebocoran"
      : item.type === "finding"
      ? "Persepsi Publik & Fakta Data"
      : "Langkah Aksi & Mitigasi");

  const badgeText =
    item.badgeText ||
    (item.type === "issue"
      ? "Critical Insight"
      : item.type === "finding"
      ? "Key Finding"
      : "Strategic Action");

  const badgeTone =
    item.badgeTone ||
    (item.type === "issue" ? "critical" : item.type === "finding" ? "warning" : "info");

  // Calculate motion offset
  const xOffset = isActive ? 0 : isPrev ? -250 : 250;
  const cardScale = isActive ? 1 : 0.85;
  const cardOpacity = isActive ? 1 : 0.35;
  const cardBlur = isActive ? "blur(0px)" : "blur(4px)";
  const cardZIndex = isActive ? 10 : 2;

  return (
    <motion.div
      initial={false}
      animate={{
        x: xOffset,
        scale: cardScale,
        opacity: cardOpacity,
        filter: cardBlur,
        zIndex: cardZIndex,
      }}
      transition={{
        type: "spring",
        stiffness: 250,
        damping: 25,
      }}
      onClick={() => {
        if (!isActive) onClick();
      }}
      className={cn(
        "absolute top-0 w-full max-w-[760px] md:w-[90vw] lg:w-[760px] rounded-2xl border p-5 sm:p-7 shadow-xl select-none font-mono transition-colors duration-300",
        isActive
          ? "cursor-default border-primary/50 shadow-[0_20px_60px_rgba(0,0,0,0.5)] dark:shadow-[0_20px_60px_rgba(0,0,0,0.7)] bg-card"
          : "cursor-pointer hover:opacity-60 border-border bg-card/60"
      )}
      style={{
        boxShadow: isActive
          ? "0 20px 60px rgba(0, 0, 0, 0.4), 0 0 40px rgba(59, 130, 246, 0.15)"
          : "0 15px 40px rgba(15, 23, 42, 0.08)",
      }}
    >
      {/* Header Bar inside card */}
      <div className="flex items-start justify-between gap-4 pb-4 border-b border-border/70">
        <div className="flex items-center gap-3">
          {/* Numbered Indicator */}
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-mono text-base font-extrabold border border-primary/30 bg-primary/10 text-primary">
            0{index + 1}
          </div>

          <div>
            <h3 className="text-base sm:text-lg font-extrabold tracking-tight uppercase text-foreground">
              {item.title}
            </h3>
            <p className="text-[11px] text-muted-foreground mt-0.5 tracking-wide">
              {categoryName}
            </p>
          </div>
        </div>

        {/* AI Analysis & Status Badge */}
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <span className="text-[9px] font-bold tracking-widest uppercase text-muted-foreground">
            AI ANALYSIS
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-lg border",
              getBadgeStyle(badgeTone)
            )}
          >
            {getBadgeIcon(badgeTone)}
            <span>{badgeText}</span>
          </span>
        </div>
      </div>

      {/* Card Body Content: Bullet list with internal scroll */}
      <div className="mt-5 max-h-[340px] sm:max-h-[360px] overflow-y-auto pr-2 space-y-3.5 scrollbar-thin">
        {item.content && item.content.length > 0 ? (
          item.content.map((bullet, bIdx) => (
            <motion.div
              key={bIdx}
              initial={isActive ? { opacity: 0, x: -8 } : false}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.25, delay: bIdx * 0.04 }}
              className="flex items-start gap-3 text-xs sm:text-sm leading-relaxed group"
            >
              <div className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary group-hover:scale-150 transition-transform duration-200" />
              <p className="flex-1 leading-relaxed text-foreground font-normal">
                {renderFormattedText(bullet)}
              </p>
            </motion.div>
          ))
        ) : (
          <p className="text-xs italic text-muted-foreground py-6 text-center">
            Tidak ada poin data intelijen.
          </p>
        )}
      </div>
    </motion.div>
  );
}
