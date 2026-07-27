"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import type {
  PlatformStat,
  SentimentDistribution,
  SocialPulsePoint,
} from "../adapters/visualizationAdapter";

export interface AnalyticsChartProps {
  type: "area" | "donut" | "bar";
  socialPulseData?: SocialPulsePoint[];
  sentimentData?: SentimentDistribution[];
  platformData?: PlatformStat[];
  height?: number;
}

export function AnalyticsChart({
  type,
  socialPulseData = [],
  sentimentData = [],
  platformData = [],
  height = 260,
}: AnalyticsChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (type === "area") {
    // Render Animated SVG Area Chart for Social Pulse
    const maxVal = Math.max(
      ...socialPulseData.map((d) => Math.max(d.keywords, d.hashtags, d.mentions)),
      100
    );

    const width = 600;
    const chartHeight = height - 40;
    const paddingX = 40;
    const paddingY = 20;

    const pointsCount = socialPulseData.length || 1;
    const stepX = (width - paddingX * 2) / Math.max(pointsCount - 1, 1);

    const makePath = (key: "keywords" | "hashtags" | "mentions") => {
      if (socialPulseData.length === 0) return "";
      return socialPulseData
        .map((d, i) => {
          const x = paddingX + i * stepX;
          const y = chartHeight - (d[key] / maxVal) * (chartHeight - paddingY * 2);
          return `${i === 0 ? "M" : "L"} ${x} ${y}`;
        })
        .join(" ");
    };

    const makeClosedArea = (key: "keywords" | "hashtags" | "mentions") => {
      const path = makePath(key);
      if (!path) return "";
      const lastX = paddingX + (socialPulseData.length - 1) * stepX;
      return `${path} L ${lastX} ${chartHeight} L ${paddingX} ${chartHeight} Z`;
    };

    return (
      <div className="w-full relative flex flex-col justify-between">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto overflow-visible select-none"
        >
          <defs>
            <linearGradient id="gradKeywords" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="gradMentions" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10B981" stopOpacity="0.3" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((ratio, i) => {
            const y = paddingY + ratio * (chartHeight - paddingY * 2);
            return (
              <line
                key={i}
                x1={paddingX}
                y1={y}
                x2={width - paddingX}
                y2={y}
                stroke="var(--border-default)"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
            );
          })}

          {/* Area Fill */}
          <motion.path
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5 }}
            d={makeClosedArea("mentions")}
            fill="url(#gradMentions)"
          />
          <motion.path
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.1 }}
            d={makeClosedArea("keywords")}
            fill="url(#gradKeywords)"
          />

          {/* Lines */}
          <motion.path
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.8 }}
            d={makePath("mentions")}
            fill="none"
            stroke="#10B981"
            strokeWidth="2.5"
          />
          <motion.path
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.8, delay: 0.1 }}
            d={makePath("keywords")}
            fill="none"
            stroke="var(--accent-primary-token)"
            strokeWidth="2.5"
          />

          {/* Interactive Data Points */}
          {socialPulseData.map((d, i) => {
            const x = paddingX + i * stepX;
            const yKey = chartHeight - (d.keywords / maxVal) * (chartHeight - paddingY * 2);
            const isHovered = hoveredIdx === i;

            return (
              <g key={i} onMouseEnter={() => setHoveredIdx(i)} onMouseLeave={() => setHoveredIdx(null)}>
                <circle
                  cx={x}
                  cy={yKey}
                  r={isHovered ? 6 : 4}
                  fill="var(--accent-primary-token)"
                  stroke="var(--surface-card)"
                  strokeWidth="2"
                  className="cursor-pointer transition-all duration-200"
                />
                <text
                  x={x}
                  y={height - 5}
                  textAnchor="middle"
                  fill="var(--text-secondary-token)"
                  className="text-[10px] font-mono"
                >
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Legend Footer */}
        <div className="flex items-center justify-center gap-6 mt-2 text-xs font-mono">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: "var(--accent-primary-token)" }} />
            <span style={{ color: "var(--text-secondary-token)" }}>Kata Kunci (Keywords)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            <span style={{ color: "var(--text-secondary-token)" }}>Mention Volum</span>
          </div>
        </div>
      </div>
    );
  }

  if (type === "donut") {
    // Render Animated Donut Chart for Sentiment Intelligence
    const totalVal = sentimentData.reduce((acc, curr) => acc + curr.value, 0) || 1;
    const segments = sentimentData.map((item, index) => {
      const strokeLength = (item.value / totalVal) * 283;
      const previousLength = sentimentData
        .slice(0, index)
        .reduce((total, previous) => total + (previous.value / totalVal) * 283, 0);

      return {
        ...item,
        strokeDasharray: `${strokeLength} 283`,
        strokeDashoffset: -previousLength,
      };
    });

    return (
      <div className="flex flex-col sm:flex-row items-center justify-around gap-6 py-2">
        <div className="relative w-44 h-44 flex items-center justify-center shrink-0">
          <svg viewBox="0 0 100 100" className="w-full h-full transform -rotate-90">
            {segments.map((item, i) => (
              <motion.circle
                key={item.category}
                cx="50"
                cy="50"
                r="40"
                fill="none"
                stroke={item.color}
                strokeWidth="12"
                strokeDasharray={item.strokeDasharray}
                strokeDashoffset={item.strokeDashoffset}
                initial={{ strokeDasharray: "0 283" }}
                animate={{ strokeDasharray: item.strokeDasharray }}
                transition={{ duration: 0.8, delay: i * 0.15 }}
                className="transition-all hover:opacity-80 cursor-pointer"
              />
            ))}
          </svg>
          <div className="absolute flex flex-col items-center justify-center text-center">
            <span className="text-xl font-bold font-mono" style={{ color: "var(--text-primary-token)" }}>
              {totalVal}
            </span>
            <span className="text-[10px] font-mono tracking-widest uppercase" style={{ color: "var(--text-secondary-token)" }}>
              TOTAL REKAP
            </span>
          </div>
        </div>

        {/* Legend & Breakdown List */}
        <div className="flex-1 space-y-2.5 w-full">
          {sentimentData.map((item, i) => (
            <div
              key={i}
              style={{ borderColor: "var(--border-default)" }}
              className="flex items-center justify-between p-2 rounded-lg border bg-accent/5 hover:bg-accent/15 transition-colors text-xs font-mono"
            >
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-sm shrink-0" style={{ backgroundColor: item.color }} />
                <span className="font-semibold" style={{ color: "var(--text-primary-token)" }}>
                  {item.category}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-bold" style={{ color: "var(--text-primary-token)" }}>
                  {item.value} item
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ backgroundColor: `${item.color}20`, color: item.color }}>
                  {item.percentage}%
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Render Horizontal Bar Chart for Platform Intelligence
  return (
    <div className="space-y-3 py-2 w-full">
      {platformData.map((item, i) => (
        <div key={i} className="space-y-1">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="font-bold flex items-center gap-2" style={{ color: "var(--text-primary-token)" }}>
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
              {item.platform}
            </span>
            <span style={{ color: "var(--text-secondary-token)" }}>
              <strong style={{ color: "var(--text-primary-token)" }}>{item.posts}</strong> posting ({item.share}%)
            </span>
          </div>

          <div
            className="w-full h-3 rounded-full overflow-hidden p-0.5"
            style={{ backgroundColor: "var(--border-default)" }}
          >
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${item.share}%` }}
              transition={{ duration: 0.6, delay: i * 0.1 }}
              className="h-full rounded-full"
              style={{ backgroundColor: item.color }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
