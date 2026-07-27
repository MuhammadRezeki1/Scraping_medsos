"use client";

import React from "react";
import { motion } from "framer-motion";
import {
  FileText,
  BrainCircuit,
  Layers,
  MessageSquare,
  FileCheck2,
} from "lucide-react";

export type SecondaryWorkspaceTabId =
  | "executive-summary"
  | "ai-analysis"
  | "source-intelligence"
  | "top-comments"
  | "executive-report";

interface WorkspaceTabItem {
  id: SecondaryWorkspaceTabId;
  label: string;
  icon: React.ReactNode;
  badge?: string | number | undefined;
}

interface WorkspaceTabsProps {
  activeTab: SecondaryWorkspaceTabId;
  onTabChange: (tabId: SecondaryWorkspaceTabId) => void;
  counts?: {
    comments?: number | undefined;
    sources?: number | undefined;
    issues?: number | undefined;
  } | undefined;
}

export function WorkspaceTabs({
  activeTab,
  onTabChange,
  counts = {},
}: WorkspaceTabsProps) {
  const tabs: WorkspaceTabItem[] = [
    {
      id: "executive-summary",
      label: "Executive Summary",
      icon: <FileText className="h-4 w-4" />,
    },
    {
      id: "ai-analysis",
      label: "AI Analysis",
      icon: <BrainCircuit className="h-4 w-4 text-purple-500" />,
      badge: counts.issues ? `${counts.issues} Items` : undefined,
    },
    {
      id: "source-intelligence",
      label: "Source Intelligence",
      icon: <Layers className="h-4 w-4 text-primary" />,
      badge: counts.sources ? `${counts.sources} Sources` : undefined,
    },
    {
      id: "top-comments",
      label: "Top Comments",
      icon: <MessageSquare className="h-4 w-4 text-indigo-500" />,
      badge: counts.comments ? `${counts.comments}` : undefined,
    },
    {
      id: "executive-report",
      label: "Executive Report",
      icon: <FileCheck2 className="h-4 w-4 text-emerald-500" />,
    },
  ];

  return (
    <nav
      aria-label="Secondary Intelligence Workspace Navigation"
      className="sticky top-0 z-20 -mx-1 rounded-xl border border-border bg-muted/40 p-1.5 backdrop-blur-md shadow-xs transition-colors duration-200"
    >
      <div className="flex gap-1 overflow-x-auto scrollbar-none">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onTabChange(tab.id)}
              className={`relative flex h-10 shrink-0 items-center gap-2 rounded-lg px-4 font-mono text-xs font-bold tracking-wider uppercase transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                isActive
                  ? "text-foreground font-extrabold"
                  : "text-muted-foreground hover:text-foreground hover:bg-card/40"
              }`}
            >
              <span className="relative z-10 flex items-center gap-2">
                {tab.icon}
                <span>{tab.label}</span>
                {tab.badge && (
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "bg-muted text-muted-foreground border border-border"
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </span>

              {/* Active Tab Background Overlay */}
              {isActive && (
                <motion.div
                  layoutId="activeWorkspaceTabBg"
                  className="absolute inset-0 rounded-lg bg-card border border-border shadow-xs"
                  transition={{ type: "spring", stiffness: 400, damping: 30 }}
                />
              )}

              {/* Active Tab Underline Indicator */}
              {isActive && (
                <motion.div
                  layoutId="activeWorkspaceTabUnderline"
                  className="absolute bottom-0 left-3 right-3 h-0.5 rounded-full bg-primary shadow-[0_0_8px_rgba(59,130,246,0.5)]"
                  transition={{ type: "spring", stiffness: 400, damping: 30 }}
                />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
