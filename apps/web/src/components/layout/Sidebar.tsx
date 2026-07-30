"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Search,
  Monitor,
  Boxes,
  FileText,
  Settings,
  ChevronLeft,
  ChevronRight,
  Shield,
  CalendarClock,
  HeartPulse,
  BellRing,
  Building2,
  KeyRound,
  Cookie,
  BarChart3,
  X,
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
  group: "Operations" | "Execution" | "Analysis & Monitoring" | "Administration";
  hidden?: boolean;
}

export const NAV_GROUPS = [
  "Operations",
  "Execution",
  "Analysis & Monitoring",
  "Administration",
] as const;

export const NAV_ITEMS: NavItem[] = [
  {
    label: "Dashboard",
    href: "/dashboard",
    icon: LayoutDashboard,
    module: "dashboard",
    group: "Operations",
  },
  {
    label: "Investigation",
    href: "/investigations",
    icon: Search,
    module: "investigations",
    group: "Operations",
  },
  { label: "Reports", href: "/reports", icon: FileText, module: "reports", group: "Operations" },

  { label: "Engines", href: "/engines", icon: Boxes, module: "engines", group: "Execution" },
  {
    label: "Sessions",
    href: "/engine-sessions",
    icon: Cookie,
    module: "engine-sessions",
    group: "Execution",
  },
  {
    label: "Laporan Harian",
    href: "/schedulers",
    icon: CalendarClock,
    module: "schedulers",
    group: "Execution",
  },

  {
    label: "IPOLEKSOSBUDHANKAM",
    href: "/ipoleksosbudhankam",
    icon: BarChart3,
    module: "ipoleksosbudhankam",
    group: "Analysis & Monitoring",
  },
  {
    label: "Monitoring",
    href: "/monitoring",
    icon: HeartPulse,
    module: "monitoring",
    group: "Analysis & Monitoring",
  },
  {
    label: "Alerts",
    href: "/alerts",
    icon: BellRing,
    module: "alerts",
    group: "Analysis & Monitoring",
  },
  {
    label: "Browser",
    href: "/browser",
    icon: Monitor,
    module: "browser",
    group: "Analysis & Monitoring",
    hidden: true,
  },

  {
    label: "Workspaces",
    href: "/workspaces",
    icon: Building2,
    module: "workspaces",
    group: "Administration",
  },
  {
    label: "Access",
    href: "/access-control",
    icon: KeyRound,
    module: "access-control",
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
  const { isCollapsed, toggleSidebar, isMobileOpen, setMobileOpen } = useSidebarStore();
  const { canAccessModule } = usePermission();

  const visibleNavItems = NAV_ITEMS.filter((item) => !item.hidden && canAccessModule(item.module));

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
          isCollapsed ? "w-16" : "w-60",
          isMobileOpen && "flex w-60 translate-x-0",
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
              <div className="flex items-center justify-center h-8 w-8 rounded-md bg-primary text-primary-foreground font-bold shadow-sm shrink-0">
                <Shield className="h-4 w-4" />
              </div>
              <div className="flex flex-col">
                <span className="font-bold tracking-tight text-foreground text-sm leading-none">
                  SIOS PLATFORM
                </span>
                <span className="text-[9px] text-primary font-mono font-bold uppercase tracking-wider mt-0.5">
                  INTEL v3.0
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
                {(!isCollapsed || isMobileOpen) && (
                  <div className="px-2 text-[10px] font-mono font-bold uppercase tracking-widest text-muted-foreground/70">
                    {groupName}
                  </div>
                )}
                {groupItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        "flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-all group relative",
                        isActive
                          ? "bg-primary text-primary-foreground font-semibold shadow-sm"
                          : "text-muted-foreground hover:text-foreground hover:bg-accent",
                      )}
                      title={isCollapsed && !isMobileOpen ? item.label : undefined}
                    >
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0",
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
