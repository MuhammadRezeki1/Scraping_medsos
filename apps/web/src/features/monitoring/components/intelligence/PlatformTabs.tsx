"use client";

import React from "react";
import { Newspaper } from "lucide-react";

export type PlatformType = "all" | "instagram" | "tiktok" | "twitter" | "news";

interface PlatformTabsProps {
  activeTab: PlatformType;
  onTabChange: (tab: PlatformType) => void;
  counts?: Record<string, number>;
}

export function PlatformTabs({
  activeTab,
  onTabChange,
  counts = {},
}: PlatformTabsProps) {
  const tabs: Array<{ id: PlatformType; label: string; icon: React.ReactNode }> = [
    {
      id: "all",
      label: "All Sources",
      icon: (
        <span className="font-mono text-[10px] font-bold px-1 rounded bg-primary/20 text-primary">
          ALL
        </span>
      ),
    },
    {
      id: "instagram",
      label: "Instagram",
      icon: (
        <svg className="h-4 w-4 fill-current text-pink-500" viewBox="0 0 24 24">
          <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
        </svg>
      ),
    },
    {
      id: "tiktok",
      label: "TikTok",
      icon: (
        <svg className="h-4 w-4 fill-current text-teal-400" viewBox="0 0 24 24">
          <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64c.29 0 .56.04.82.12V9.4a6.33 6.33 0 0 0-1-.08A6.34 6.34 0 0 0 3 15.66a6.34 6.34 0 0 0 10.86 4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.15z" />
        </svg>
      ),
    },
    {
      id: "twitter",
      label: "Twitter/X",
      icon: (
        <svg className="h-3.5 w-3.5 fill-current text-foreground" viewBox="0 0 24 24">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
      ),
    },
    {
      id: "news",
      label: "News",
      icon: <Newspaper className="h-4 w-4 text-emerald-500" />,
    },
  ];

  return (
    <div
      role="tablist"
      aria-label="Platform Sources"
      className="flex gap-2 overflow-x-auto border-b border-border pb-2 scrollbar-none"
    >
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id;
        const count = counts[tab.id];

        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onTabChange(tab.id)}
            className={`flex h-9 shrink-0 items-center gap-2 rounded-lg px-3.5 font-mono text-xs font-semibold tracking-wide transition-all duration-150 ${
              isActive
                ? "bg-primary text-primary-foreground shadow-xs"
                : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground border border-border/50"
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {typeof count === "number" && count > 0 && (
              <span
                className={`ml-1 rounded px-1.5 py-0.2 text-[10px] tabular-nums font-mono ${
                  isActive
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-muted text-muted-foreground border border-border"
                }`}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
