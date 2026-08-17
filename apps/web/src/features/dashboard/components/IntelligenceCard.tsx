"use client";

import React from "react";
import { cn } from "../../../lib/utils";

export interface IntelligenceCardProps {
  title: string;
  subtitle?: string;
  badgeText?: string;
  statusLight?: "healthy" | "warning" | "critical" | "idle";
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function IntelligenceCard({
  title,
  subtitle,
  badgeText,
  statusLight,
  action,
  children,
  className,
}: IntelligenceCardProps) {
  return (
    <div
      style={{
        backgroundColor: "color-mix(in srgb, var(--surface-card) 95%, transparent)",
        borderColor: "var(--border-default)",
        color: "var(--text-primary-token)",
        boxShadow: "var(--card-shadow-token)",
        transition:
          "background-color 250ms ease, border-color 250ms ease, color 250ms ease, box-shadow 250ms ease",
      }}
      className={cn(
        "rounded-xl border p-4 sm:p-5 flex flex-col justify-between backdrop-blur-md relative overflow-hidden group hover:border-blue-500/40",
        className,
      )}
    >
      {/* Header Bar */}
      <div
        className="flex items-start justify-between gap-3 pb-3 mb-3 border-b"
        style={{ borderColor: "var(--border-default)" }}
      >
        <div className="flex items-center gap-2.5">
          {statusLight && (
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span
                className={cn(
                  "animate-ping absolute inline-flex h-full w-full rounded-full opacity-75",
                  statusLight === "healthy" && "bg-emerald-400",
                  statusLight === "warning" && "bg-amber-400",
                  statusLight === "critical" && "bg-rose-400",
                  statusLight === "idle" && "bg-slate-400",
                )}
              />
              <span
                className={cn(
                  "relative inline-flex rounded-full h-2.5 w-2.5",
                  statusLight === "healthy" && "bg-emerald-500",
                  statusLight === "warning" && "bg-amber-500",
                  statusLight === "critical" && "bg-rose-500",
                  statusLight === "idle" && "bg-slate-400",
                )}
              />
            </span>
          )}
          <div>
            <h3
              className="text-sm font-bold tracking-tight font-mono uppercase"
              style={{ color: "var(--text-primary-token)" }}
            >
              {title}
            </h3>
            {subtitle && (
              <p
                className="text-[11px] font-mono mt-0.5"
                style={{ color: "var(--text-secondary-token)" }}
              >
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {badgeText && (
            <span
              style={{
                backgroundColor: "var(--accent-muted-token)",
                color: "var(--accent-primary-token)",
                borderColor: "var(--border-default)",
              }}
              className="font-mono text-[10px] font-bold px-2 py-0.5 rounded border uppercase"
            >
              {badgeText}
            </span>
          )}
          {action}
        </div>
      </div>

      {/* Body Content */}
      <div className="flex-1">{children}</div>
    </div>
  );
}
