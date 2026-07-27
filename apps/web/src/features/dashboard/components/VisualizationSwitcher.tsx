"use client";

import React from "react";
import { motion } from "framer-motion";
import { cn } from "../../../lib/utils";
import {
  LayoutDashboard,
  Activity,
  PieChart,
  Share2,
  Network,
  Cpu,
} from "lucide-react";

export type VisualizationMode =
  | "Overview"
  | "Social Pulse"
  | "Sentiment Intelligence"
  | "Platform Intelligence"
  | "Actor Network"
  | "Runtime";

export interface VisualizationSwitcherProps {
  currentMode: VisualizationMode;
  onModeChange: (mode: VisualizationMode) => void;
  className?: string;
}

const MODES: { id: VisualizationMode; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "Overview", label: "Overview", icon: LayoutDashboard },
  { id: "Social Pulse", label: "Social Pulse", icon: Activity },
  { id: "Sentiment Intelligence", label: "Sentiment", icon: PieChart },
  { id: "Platform Intelligence", label: "Platforms", icon: Share2 },
  { id: "Actor Network", label: "Actor Network", icon: Network },
  { id: "Runtime", label: "Runtime Telemetry", icon: Cpu },
];

export function VisualizationSwitcher({
  currentMode,
  onModeChange,
  className,
}: VisualizationSwitcherProps) {
  return (
    <div
      style={{
        backgroundColor: "var(--background-secondary)",
        borderColor: "var(--border-default)",
      }}
      className={cn(
        "flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl border w-full overflow-x-auto scrollbar-none",
        className
      )}
    >
      <span className="text-[11px] font-mono font-bold px-2 py-1 uppercase tracking-wider shrink-0 hidden md:inline-block" style={{ color: "var(--text-secondary-token)" }}>
        VISUALIZATION MODE:
      </span>

      <div className="flex items-center gap-1 flex-1 overflow-x-auto">
        {MODES.map((m) => {
          const isActive = currentMode === m.id;
          const Icon = m.icon;

          return (
            <button
              key={m.id}
              onClick={() => onModeChange(m.id)}
              className="relative px-3 py-1.5 rounded-lg text-xs font-mono font-semibold flex items-center gap-2 transition-colors shrink-0 z-10"
              style={{
                color: isActive ? "var(--accent-primary-token)" : "var(--text-secondary-token)",
              }}
            >
              {isActive && (
                <motion.div
                  layoutId="activeVisualizationTab"
                  transition={{ type: "spring", stiffness: 350, damping: 30 }}
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    boxShadow: "var(--card-shadow-token)",
                  }}
                  className="absolute inset-0 rounded-lg border -z-10"
                />
              )}
              <Icon className="h-3.5 w-3.5" />
              <span>{m.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
