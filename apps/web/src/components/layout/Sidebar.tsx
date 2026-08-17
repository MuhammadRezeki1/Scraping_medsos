"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import {
  LayoutDashboard,
  Search,
  Monitor,
  Boxes,
  Settings,
  ChevronLeft,
  ChevronRight,
  CalendarClock,
  HeartPulse,
  BellRing,
  Building2,
  KeyRound,
  Cookie,
  BarChart3,
  X,
  Database,
  Radar,
  Gauge,
  ServerCog,
  Route,
  type LucideIcon,
} from "lucide-react";
import { useSidebarStore } from "../../stores/sidebar.store";
import { usePermission } from "../../features/auth/hooks/usePermission";
import { ModuleName } from "../../features/auth/services/permission.service";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  module: ModuleName;
  group:
    | "Dashboard"
    | "Collect"
    | "Listen"
    | "Search Issue"
    | "Trends"
    | "Sentiment"
    | "Narrative"
    | "Entity"
    | "Alerts"
    | "Insights"
    | "Reports"
    | "Command Center"
    | "Administration";
  hidden?: boolean;
}

export const NAV_GROUPS = [
  "Dashboard",
  "Collect",
  "Listen",
  "Search Issue",
  "Trends",
  "Sentiment",
  "Narrative",
  "Entity",
  "Alerts",
  "Insights",
  "Reports",
  "Command Center",
  "Administration",
] as const;

export const NAV_ITEMS: NavItem[] = [
  {
    label: "Dashboard",
    href: "/dashboard",
    icon: LayoutDashboard,
    module: "dashboard",
    group: "Dashboard",
  },
  {
    label: "Instagram",
    href: "/collect/instagram",
    icon: Boxes,
    module: "dataset-center",
    group: "Collect",
  },
  {
    label: "TikTok",
    href: "/collect/tiktok",
    icon: Boxes,
    module: "dataset-center",
    group: "Collect",
  },
  {
    label: "X",
    href: "/collect/twitter",
    icon: Boxes,
    module: "dataset-center",
    group: "Collect",
  },
  {
    label: "News",
    href: "/collect/news",
    icon: Boxes,
    module: "dataset-center",
    group: "Collect",
  },
  {
    label: "Active Sessions",
    href: "/engine-sessions",
    icon: Cookie,
    module: "engine-sessions",
    group: "Listen",
  },
  {
    label: "Schedule Report",
    href: "/schedulers",
    icon: CalendarClock,
    module: "schedulers",
    group: "Listen",
  },
  {
    label: "Engine Status",
    href: "/adaptive-reliability",
    icon: Gauge,
    module: "adaptive-reliability",
    group: "Listen",
    hidden: true,
  },
  {
    label: "Search Issue",
    href: "/issue-monitoring",
    icon: Radar,
    module: "issue-monitoring",
    group: "Search Issue",
  },
  {
    label: "Watchlist",
    href: "/schedulers?view=watchlist",
    icon: Radar,
    module: "schedulers",
    group: "Search Issue",
    hidden: true,
  },
  {
    label: "Timeline",
    href: "/issue-monitoring?view=timeline",
    icon: CalendarClock,
    module: "issue-monitoring",
    group: "Search Issue",
    hidden: true,
  },
  ...([["Topik Isu", "trending-topics"]] as Array<[string, string]>).map(([label, view]) => ({
    label,
    href: `/ipoleksosbudhankam?view=${view}`,
    icon: BarChart3,
    module: "ipoleksosbudhankam" as ModuleName,
    group: "Trends" as const,
  })),
  ...(
    [
      ["Public Opinion", "public-opinion"],
      ["Sentiment Timeline", "sentiment-timeline"],
    ] as Array<[string, string]>
  ).map(([label, view]) => ({
    label,
    href: `/ipoleksosbudhankam?view=${view}`,
    icon: HeartPulse,
    module: "ipoleksosbudhankam" as ModuleName,
    group: "Sentiment" as const,
    hidden: true,
  })),
  ...(
    [
      ["Narrative Detection", "narrative-detection"],
      ["Counter Narrative", "counter-narrative"],
      ["Influence Mapping", "influence-mapping"],
    ] as Array<[string, string]>
  ).map(([label, view]) => ({
    label,
    href: `/ipoleksosbudhankam?view=${view}`,
    icon: Radar,
    module: "ipoleksosbudhankam" as ModuleName,
    group: "Narrative" as const,
    hidden: true,
  })),
  ...(
    [
      ["People", "people"],
      ["Organization", "organization"],
      ["Location", "location"],
      ["Hashtag", "hashtag"],
      ["Keyword", "keyword"],
    ] as Array<[string, string]>
  ).map(([label, view]) => ({
    label,
    href: `/investigations?entity=${view}`,
    icon: Search,
    module: "investigations" as ModuleName,
    group: "Entity" as const,
    hidden: true,
  })),
  {
    label: "Realtime Alerts",
    href: "/alerts",
    icon: BellRing,
    module: "alerts",
    group: "Alerts",
  },
  ...(
    [
      ["AI Summary", "ai-summary"],
      ["Pattern Discovery", "pattern-discovery"],
    ] as Array<[string, string]>
  ).map(([label, view]) => ({
    label,
    href: `/analysis-workflow?view=${view}`,
    icon: HeartPulse,
    module: "analysis-workflow" as ModuleName,
    group: "Insights" as const,
    hidden: true,
  })),
  {
    label: "Executive Report",
    href: "/reports",
    icon: Monitor,
    module: "reports",
    group: "Reports",
  },
  {
    label: "Investigation Workspace",
    href: "/investigations",
    icon: Search,
    module: "investigations",
    group: "Command Center",
    hidden: true,
  },
  {
    label: "Graph Explorer",
    href: "/dashboard?view=graph-explorer",
    icon: Radar,
    module: "dashboard",
    group: "Command Center",
    hidden: true,
  },
  {
    label: "Dataset Center",
    href: "/dataset-center",
    icon: Database,
    module: "dataset-center",
    group: "Administration",
  },
  {
    label: "Workspaces",
    href: "/workspaces",
    icon: Building2,
    module: "workspaces",
    group: "Administration",
    hidden: true,
  },
  {
    label: "User Access",
    href: "/access-control",
    icon: KeyRound,
    module: "access-control",
    group: "Administration",
  },
  {
    label: "AI Routing",
    href: "/ai-routing",
    icon: Route,
    module: "ai-routing",
    group: "Administration",
  },
  {
    label: "System Monitor",
    href: "/system-workload",
    icon: ServerCog,
    module: "system-workload",
    group: "Administration",
  },
  {
    label: "Settings",
    href: "/settings",
    icon: Settings,
    module: "settings",
    group: "Administration",
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { isCollapsed, toggleSidebar, isMobileOpen, setMobileOpen } = useSidebarStore();
  const { canAccessModule, role } = usePermission();

  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (item.hidden || !canAccessModule(item.module)) return false;
    // Analysts need direct access to each collected platform, while Dataset
    // Center remains an administrative surface.
    if (role === "Analyst" && item.href === "/dataset-center") return false;
    if (
      (role === "Administrator" || role === "Analyst") &&
      (item.href === "/reports" || item.href === "/issue-monitoring")
    ) {
      return false;
    }
    return true;
  });

  return (
    <>
      {/* Mobile Backdrop Drawer Overlay */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={cn(
          "fixed top-0 left-0 z-50 flex flex-col h-full bg-card border-r border-border transition-all duration-300 ease-in-out",
          "hidden lg:flex",
          isCollapsed ? "w-16" : "w-64",
          isMobileOpen && "flex w-64 translate-x-0",
          !isMobileOpen && "lg:translate-x-0 -translate-x-full",
        )}
      >
        {/* Brand Header */}
        <div
          className={cn(
            "flex items-center h-14 border-b border-border",
            isCollapsed ? "justify-center" : "justify-between px-3.5",
          )}
        >
          {(!isCollapsed || isMobileOpen) && (
            <Link href="/dashboard" className="flex items-center gap-2.5">
              <Image
                src="/brand/omega-emblem.png"
                alt="OMEGA"
                width={34}
                height={34}
                className="h-8 w-8 shrink-0 object-contain drop-shadow-[0_0_10px_rgba(212,175,55,0.2)]"
              />
              <div className="flex flex-col">
                <span className="font-bold tracking-tight text-foreground text-sm leading-none">
                  O.M.E.G.A
                </span>
                <span
                  className="max-w-[168px] truncate text-[8px] text-primary font-mono font-semibold tracking-wide mt-0.5"
                  title="Open-source Media Extraction & Graph Analytics"
                >
                  Open-source Media Extraction &amp; Graph Analytics
                </span>
              </div>
            </Link>
          )}

          {/* Mobile close button */}
          <div className="flex lg:hidden">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMobileOpen(false)}
              className="h-7 w-7"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          {/* Desktop Collapse Toggle */}
          <div className="hidden lg:flex">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleSidebar}
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {isCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <ChevronLeft className="h-3.5 w-3.5" />
              )}
            </Button>
          </div>
        </div>

        {/* Grouped Navigation Items */}
        <div className="flex-1 overflow-y-auto py-3 px-2 space-y-4">
          {NAV_GROUPS.map((groupName) => {
            const groupItems = visibleNavItems.filter((item) => item.group === groupName);
            if (groupItems.length === 0) return null;

            return (
              <div key={groupName} className="space-y-1">
                {groupName !== "Dashboard" && (!isCollapsed || isMobileOpen) && (
                  <div className="px-2 text-[10px] font-mono font-bold uppercase tracking-widest text-muted-foreground/70">
                    {groupName}
                  </div>
                )}
                {groupItems.map((item) => {
                  const Icon = item.icon;
                  const [itemPath, queryString] = item.href.split("?", 2);
                  const itemView = queryString
                    ? new URLSearchParams(queryString).get("view")
                    : null;
                  const isActive =
                    (pathname === itemPath || pathname.startsWith(`${itemPath}/`)) &&
                    (!itemView || searchParams.get("view") === itemView);

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-all group relative",
                        isActive
                          ? "bg-primary text-primary-foreground font-semibold shadow-sm"
                          : "text-muted-foreground hover:text-foreground hover:bg-accent",
                      )}
                      title={isCollapsed && !isMobileOpen ? item.label : undefined}
                    >
                      <Icon
                        className={cn(
                          "h-[18px] w-[18px] shrink-0",
                          isActive
                            ? "text-primary-foreground"
                            : "text-muted-foreground group-hover:text-foreground",
                        )}
                      />
                      {(!isCollapsed || isMobileOpen) && (
                        <span className="truncate">{item.label}</span>
                      )}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </div>
      </aside>
    </>
  );
}
