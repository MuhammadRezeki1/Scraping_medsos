"use client";

import { Activity, Server } from "lucide-react";

interface HealthIndicatorProps {
  status?: "healthy" | "warning" | "error";
  label?: string;
  latency?: string;
}

export function HealthIndicator({
  status = "healthy",
  label = "SYSTEM ONLINE",
  latency = "12ms",
}: HealthIndicatorProps) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-border bg-card/60 px-2.5 py-1 text-xs font-mono">
      <span className="relative flex h-2 w-2">
        {status === "healthy" && (
          <>
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </>
        )}
        {status === "warning" && (
          <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
        )}
        {status === "error" && (
          <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
        )}
      </span>
      <span className="text-[11px] font-semibold text-foreground tracking-wider">{label}</span>
      <span className="text-[10px] text-muted-foreground">({latency})</span>
    </div>
  );
}
