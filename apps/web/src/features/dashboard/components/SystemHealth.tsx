"use client";

import React from "react";
import { motion } from "framer-motion";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { cn } from "../../../lib/utils";
import type { RuntimeTelemetry } from "../adapters/visualizationAdapter";

export interface SystemHealthProps {
  services: RuntimeTelemetry[];
  className?: string;
}

export function SystemHealth({ services, className }: SystemHealthProps) {
  return (
    <div className={cn("space-y-3", className)}>
      {services.map((item, i) => {
        const isHealthy = item.status === "HEALTHY";
        return (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: i * 0.05 }}
            style={{
              backgroundColor: "var(--surface-elevated-card)",
              borderColor: "var(--border-default)",
              transition: "background-color 250ms ease, border-color 250ms ease",
            }}
            className="flex items-center justify-between p-3 rounded-lg border text-xs font-mono group hover:border-blue-500/40"
          >
            <div className="flex items-center gap-3">
              <div
                style={{
                  backgroundColor: isHealthy ? "rgba(16, 185, 129, 0.1)" : "rgba(244, 63, 94, 0.1)",
                  color: isHealthy ? "#10B981" : "#F43F5E",
                }}
                className="p-2 rounded-md border border-transparent shrink-0"
              >
                {isHealthy ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
              </div>
              <div>
                <p className="font-bold tracking-tight" style={{ color: "var(--text-primary-token)" }}>
                  {item.service}
                </p>
                <p className="text-[10px] mt-0.5" style={{ color: "var(--text-secondary-token)" }}>
                  Heartbeat: {item.lastHeartbeat}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <span
                style={{
                  backgroundColor: "var(--background-secondary)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-secondary-token)",
                }}
                className="px-2 py-0.5 rounded border text-[10px] font-bold"
              >
                {item.latencyMs} ms
              </span>
              <span
                className="px-2 py-0.5 rounded border text-[10px] font-bold uppercase"
                style={{
                  backgroundColor: isHealthy ? "rgba(16, 185, 129, 0.15)" : "rgba(244, 63, 94, 0.15)",
                  color: isHealthy ? "#10B981" : "#F43F5E",
                  borderColor: "var(--border-default)",
                }}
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
