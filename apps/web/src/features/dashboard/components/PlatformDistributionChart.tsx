"use client";

import React from "react";
import { motion } from "framer-motion";
import type { PlatformStat } from "../adapters/visualizationAdapter";
import { PlatformLogo } from "./SocialIntelligencePulse";

export interface PlatformDistributionChartProps {
  data: PlatformStat[];
}

export function PlatformDistributionChart({ data = [] }: PlatformDistributionChartProps) {
  return (
    <div className="space-y-4 py-1 w-full font-mono">
      {data.map((item, i) => (
        <div key={item.platform} className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold flex items-center gap-2 text-foreground">
              <PlatformLogo platform={item.platform} size={16} />
              {item.platform}
            </span>
            <span className="text-muted-foreground">
              <strong className="text-foreground">{item.posts.toLocaleString()}</strong> records ({item.share}%)
            </span>
          </div>

          {/* Bar track */}
          <div className="w-full h-3.5 rounded-full overflow-hidden bg-muted/50 p-0.5 border border-border/40">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${item.share}%` }}
              transition={{ duration: 0.7, delay: i * 0.12, ease: "easeOut" }}
              className="h-full rounded-full"
              style={{ backgroundColor: item.color }}
            />
          </div>
        </div>
      ))}

      <div className="pt-2 flex items-center justify-between text-[11px] text-muted-foreground border-t border-border/40">
        <span>Active Platform Harvesters</span>
        <span className="font-bold text-foreground">{data.length} Channels Online</span>
      </div>
    </div>
  );
}
