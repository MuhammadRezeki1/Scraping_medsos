"use client";

import { useTheme } from "next-themes";
import Image from "next/image";
import {
  Menu,
  Sun,
  Moon,
  Bell,
  Search,
  Building2,
  LogOut,
  Command,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  X,
} from "lucide-react";
import { Button } from "../ui/button";
import { useSidebarStore } from "../../stores/sidebar.store";
import { useWorkspaceStore } from "../../stores/workspace.store";
import { useAuth } from "../../features/auth/hooks/useAuth";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CommandPalette } from "../enterprise/CommandPalette";
import { HealthIndicator } from "../enterprise/HealthIndicator";
import { useAlertNotifications } from "../../features/alert/hooks/useAlerts";
import type { AlertItem } from "../../features/alert/types/alert.types";
import { formatAlertReceivedAt } from "../../features/alert/utils/alert-time";

export function Header() {
  const { theme, setTheme } = useTheme();
  const { toggleMobile } = useSidebarStore();
  const activeWorkspace = useWorkspaceStore((state) => state.activeWorkspace);
  const { user, role, logout } = useAuth();
  const router = useRouter();

  const [isUserOpen, setIsUserOpen] = useState(false);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<AlertItem | null>(null);
  const alertsQuery = useAlertNotifications(activeWorkspace?.id ?? null);
  const allEngineNotifications = useMemo(
    () => (alertsQuery.data ?? []).filter((alert) => alert.source.startsWith("engine:")),
    [alertsQuery.data],
  );
  const engineNotifications = useMemo(
    () => allEngineNotifications.slice(0, 5),
    [allEngineNotifications],
  );
  const activeEngineAlertCount = allEngineNotifications.filter((alert) =>
    ["ACTIVE", "ACKNOWLEDGED", "ESCALATED"].includes(alert.status),
  ).length;
  const newestActiveEngineAlert =
    allEngineNotifications.find((alert) =>
      ["ACTIVE", "ACKNOWLEDGED", "ESCALATED"].includes(alert.status),
    ) ?? null;

  useEffect(() => {
    const newest = newestActiveEngineAlert;
    if (!newest || !activeWorkspace?.id) return;
    const storageKey = `sios:shown-engine-session-alerts:${activeWorkspace.id}`;
    let shownIds: string[] = [];
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(storageKey) ?? "[]");
      shownIds = Array.isArray(stored) ? stored.map(String) : [];
    } catch {
      shownIds = [];
    }
    if (shownIds.includes(newest.id)) return;
    window.sessionStorage.setItem(storageKey, JSON.stringify([...shownIds, newest.id].slice(-50)));
    const showTimer = window.setTimeout(() => setSessionNotice(newest), 0);
    const hideTimer = window.setTimeout(
      () => setSessionNotice((current) => (current?.id === newest.id ? null : current)),
      8_000,
    );
    return () => {
      window.clearTimeout(showTimer);
      window.clearTimeout(hideTimer);
    };
  }, [activeWorkspace?.id, newestActiveEngineAlert]);

  const recoveryNotice = sessionNotice?.source.endsWith(":recovery") ?? false;

  const handleLogout = async () => {
    await logout();
    router.push("/login");
  };

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 w-full items-center justify-between border-b border-border bg-card/80 px-4 sm:px-6 backdrop-blur-md transition-colors">
        <div className="flex items-center gap-3">
          {/* Mobile Menu Button */}
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleMobile}
            className="lg:hidden text-muted-foreground hover:text-foreground"
            aria-label="Open sidebar"
          >
            <Menu className="h-5 w-5" />
          </Button>

          {/* Workspace context is intentionally fixed for this deployment. */}
          <div className="flex items-center gap-2 rounded-md border border-border bg-card/60 px-3 py-1.5 text-xs font-medium">
            <Building2 className="h-3.5 w-3.5 text-primary" />
            <span className="max-w-[140px] truncate font-semibold text-foreground sm:max-w-[200px]">
              {activeWorkspace?.name || "Primary Intelligence Workspace"}
            </span>
          </div>

          <div className="hidden sm:block">
            <HealthIndicator status="healthy" label="Engine Status: Online" latency="12ms" />
          </div>
        </div>

        {/* Global Search & Actions */}
        <div className="flex items-center gap-2">
          {/* Command Palette Trigger */}
          <button
            onClick={() => setIsCommandOpen(true)}
            className="flex items-center gap-2 h-8 px-3 rounded-md border border-border bg-muted/40 hover:bg-muted/70 text-xs text-muted-foreground transition-colors"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Command Palette...</span>
            <kbd className="hidden md:inline-flex items-center gap-0.5 rounded border border-border bg-card px-1.5 py-0.2 text-[10px] font-mono text-muted-foreground">
              <Command className="h-2.5 w-2.5" /> K
            </kbd>
          </button>

          {/* Notifications */}
          <div className="relative">
            <Button
              variant="ghost"
              size="icon"
              className="relative h-8 w-8 text-muted-foreground hover:text-foreground"
              aria-label={`${activeEngineAlertCount} active engine notifications`}
              aria-expanded={isNotificationsOpen}
              onClick={() => setIsNotificationsOpen((open) => !open)}
            >
              <Bell className="h-4 w-4" />
              {activeEngineAlertCount > 0 ? (
                <span className="absolute right-0.5 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[9px] font-bold text-destructive-foreground">
                  {activeEngineAlertCount}
                </span>
              ) : null}
            </Button>
            {isNotificationsOpen ? (
              <div className="absolute right-0 top-10 z-50 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-md border border-border bg-popover shadow-xl">
                <div className="flex items-center justify-between border-b border-border px-3 py-2">
                  <p className="text-xs font-semibold">Engine Notifications</p>
                  <span className="text-[10px] text-muted-foreground">
                    {activeEngineAlertCount} active
                  </span>
                </div>
                <div className="max-h-80 overflow-y-auto">
                  {engineNotifications.length > 0 ? (
                    engineNotifications.map((alert) => {
                      const recovered = alert.source.endsWith(":recovery");
                      return (
                        <button
                          key={alert.id}
                          type="button"
                          onClick={() => {
                            setIsNotificationsOpen(false);
                            router.push("/alerts");
                          }}
                          className="block w-full border-b border-border px-3 py-3 text-left last:border-0 hover:bg-accent"
                        >
                          <span className="flex items-start gap-2">
                            {recovered ? (
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                            ) : (
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                            )}
                            <span>
                              <span className="block text-xs font-semibold">{alert.title}</span>
                              <span className="mt-1 line-clamp-2 block text-[11px] leading-4 text-muted-foreground">
                                {alert.message}
                              </span>
                              <span className="mt-1.5 block text-[10px] font-medium text-muted-foreground">
                                Masuk: {formatAlertReceivedAt(alert.createdAt)}
                              </span>
                            </span>
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                      No Data Available
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsNotificationsOpen(false);
                    router.push("/alerts");
                  }}
                  className="flex w-full items-center justify-center gap-1 border-t border-border px-3 py-2 text-xs font-semibold text-primary hover:bg-accent"
                >
                  View All Alerts
                  <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            ) : null}
          </div>

          {/* Theme Toggle */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            aria-label="Toggle theme"
          >
            <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
            <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
          </Button>

          {/* User Profile Dropdown */}
          <div className="relative">
            <button
              onClick={() => setIsUserOpen(!isUserOpen)}
              className="flex items-center gap-2 rounded-full p-1 border border-border hover:bg-accent transition-colors"
            >
              <Image
                src="/brand/omega-emblem.png"
                alt="Profil OMEGA"
                width={32}
                height={32}
                className="h-7 w-7 object-contain drop-shadow-[0_0_10px_rgba(212,175,55,0.22)]"
              />
            </button>

            {isUserOpen && (
              <div className="absolute right-0 mt-2 w-56 rounded-lg border border-border bg-card p-1 shadow-lg z-50 animate-fadeIn">
                <div className="px-3 py-2 border-b border-border">
                  <p className="text-xs font-semibold text-foreground truncate">
                    {user?.name || "Analyst"}
                  </p>
                  <p className="text-[10px] text-primary font-mono font-medium truncate">
                    Role: {role || "Analyst"}
                  </p>
                  <p className="text-[10px] text-muted-foreground truncate">
                    {user?.email || "operator@sios.local"}
                  </p>
                </div>
                <div className="py-1">
                  <button
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-destructive hover:bg-destructive/10 rounded-md font-medium"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign Out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {sessionNotice ? (
        <div
          role="alert"
          aria-live="assertive"
          className={`fixed right-4 top-16 z-[70] w-[min(24rem,calc(100vw-2rem))] rounded-md border bg-popover p-3 shadow-xl ${
            recoveryNotice ? "border-emerald-500/40" : "border-amber-500/40"
          }`}
        >
          <div className="flex items-start gap-3">
            {recoveryNotice ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
            ) : (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{sessionNotice.title}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {sessionNotice.message}
              </p>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                Masuk: {formatAlertReceivedAt(sessionNotice.createdAt)}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 shrink-0"
              onClick={() => setSessionNotice(null)}
              aria-label="Close notification"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      <CommandPalette open={isCommandOpen} onOpenChange={setIsCommandOpen} />
    </>
  );
}
