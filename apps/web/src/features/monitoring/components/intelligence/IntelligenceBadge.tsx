"use client";

import React from "react";

export type IntelligenceBadgeTone =
  | "critical"
  | "warning"
  | "info"
  | "success"
  | "neutral"
  | "accent";

interface IntelligenceBadgeProps {
  children: React.ReactNode;
  tone?: IntelligenceBadgeTone;
  icon?: React.ReactNode;
  className?: string;
  size?: "sm" | "md";
}

const toneStyles: Record<IntelligenceBadgeTone, string> = {
  critical:
    "bg-destructive/10 text-destructive border-destructive/30 shadow-[0_0_10px_rgba(239,68,68,0.1)]",
  warning:
    "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30 shadow-[0_0_10px_rgba(245,158,11,0.1)]",
  info:
    "bg-primary/10 text-primary border-primary/30 shadow-[0_0_10px_rgba(59,130,246,0.1)]",
  success:
    "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.1)]",
  accent:
    "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30 shadow-[0_0_10px_rgba(99,102,241,0.1)]",
  neutral:
    "bg-muted text-muted-foreground border-border",
};

export function IntelligenceBadge({
  children,
  tone = "neutral",
  icon,
  className = "",
  size = "md",
}: IntelligenceBadgeProps) {
  const sizeClasses =
    size === "sm"
      ? "px-2 py-0.5 text-[10px] gap-1"
      : "px-2.5 py-1 text-xs gap-1.5 font-medium";

  return (
    <span
      className={`inline-flex items-center rounded border font-mono tracking-wide uppercase transition-all duration-200 ${toneStyles[tone]} ${sizeClasses} ${className}`}
    >
      {icon && <span className="shrink-0">{icon}</span>}
      <span>{children}</span>
    </span>
  );
}
