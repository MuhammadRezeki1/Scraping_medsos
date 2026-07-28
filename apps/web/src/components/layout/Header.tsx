"use client";

import { useTheme } from "next-themes";
import {
  Menu,
  Sun,
  Moon,
  Bell,
  Search,
  ChevronDown,
  Building2,
  Check,
  LogOut,
  Shield,
  Command,
  AlertTriangle,
  ExternalLink,
  X,
} from "lucide-react";
import { Button } from "../ui/button";
import { useSidebarStore } from "../../stores/sidebar.store";
import { useWorkspaceStore } from "../../stores/workspace.store";
import { useAuth } from "../../features/auth/hooks/useAuth";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { CommandPalette } from "../enterprise/CommandPalette";
import { HealthIndicator } from "../enterprise/HealthIndicator";
import { useAlertNotifications } from "../../features/alert/hooks/useAlerts";
import type { AlertItem } from "../../features/alert/types/alert.types";

export function Header() {
  const { theme, setTheme } = useTheme();
  const { toggleMobile } = useSidebarStore();
  const { workspaces, activeWorkspace, allowedWorkspaceIds, setActiveWorkspace } =
    useWorkspaceStore();
  const { user, role, logout, refreshWorkspaceContext } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [isWorkspaceOpen, setIsWorkspaceOpen] = useState(false);
  const [isUserOpen, setIsUserOpen] = useState(false);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<AlertItem | null>(null);
  const lastAlertId = useRef<string | null | undefined>(undefined);
  const alertsQuery = useAlertNotifications(activeWorkspace?.id ?? null);
  const engineAlerts = useMemo(
    () =>
      (alertsQuery.data ?? [])
        .filter(
          (alert) =>
            alert.source.startsWith("engine:") &&
            ["ACTIVE", "ACKNOWLEDGED", "ESCALATED"].includes(alert.status),
        )
        .slice(0, 5),
    [alertsQuery.data],
  );

  useEffect(() => {
    const newest = engineAlerts[0] ?? null;
    if (lastAlertId.current === undefined) {
      lastAlertId.current = newest?.id ?? null;
      return;
    }
    if (!newest || newest.id === lastAlertId.current) return;
    lastAlertId.current = newest.id;
    setSessionNotice(newest);
    const timer = window.setTimeout(() => setSessionNotice(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [engineAlerts]);

  const assignedWorkspaces = useMemo(
    () => workspaces.filter((workspace) => allowedWorkspaceIds.includes(workspace.id)),
    [allowedWorkspaceIds, workspaces],
  );

  const handleSelectWorkspace = async (id: string) => {
    const previousId = activeWorkspace?.id;
    const changed = setActiveWorkspace(id);
    if (!changed) {
      setIsWorkspaceOpen(false);
      return;
    }
    try {
      await refreshWorkspaceContext(id);
      await queryClient.invalidateQueries({ queryKey: ["workspace", id] });
    } catch {
      if (previousId) setActiveWorkspace(previousId);
    }
    setIsWorkspaceOpen(false);
  };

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

          {/* Workspace Switcher */}
          <div className="relative">
            <button
              onClick={() => setIsWorkspaceOpen(!isWorkspaceOpen)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-md border border-border bg-card/60 hover:bg-accent text-xs font-medium transition-colors"
            >
              <Building2 className="h-3.5 w-3.5 text-primary" />
              <span className="max-w-[140px] sm:max-w-[200px] truncate text-foreground font-semibold">
                {activeWorkspace?.name || "Pilih Workspace"}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            </button>

            {isWorkspaceOpen && (
              <div className="absolute left-0 mt-2 w-64 rounded-lg border border-border bg-card p-1 shadow-lg z-50 animate-fadeIn">
                <div className="px-2 py-1.5 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Workspaces Scope
                </div>
                {assignedWorkspaces.map((ws) => (
                  <button
                    key={ws.id}
                    onClick={() => handleSelectWorkspace(ws.id)}
                    className="flex items-center justify-between w-full px-2.5 py-2 text-xs rounded-md hover:bg-accent text-left font-medium"
                  >
                    <div className="flex flex-col">
                      <span className="text-foreground font-semibold">{ws.name}</span>
                      <span className="text-[10px] text-muted-foreground">Assigned scope</span>
                    </div>
                    {activeWorkspace?.id === ws.id && (
                      <Check className="h-3.5 w-3.5 text-primary shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="hidden sm:block">
            <HealthIndicator status="healthy" label="SYSTEM ONLINE" latency="12ms" />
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
              aria-label={`${engineAlerts.length} notifikasi engine aktif`}
              aria-expanded={isNotificationsOpen}
              onClick={() => setIsNotificationsOpen((open) => !open)}
            >
              <Bell className="h-4 w-4" />
              {engineAlerts.length > 0 ? (
                <span className="absolute right-0.5 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[9px] font-bold text-destructive-foreground">
                  {engineAlerts.length}
                </span>
              ) : null}
            </Button>
            {isNotificationsOpen ? (
              <div className="absolute right-0 top-10 z-50 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-md border border-border bg-popover shadow-xl">
                <div className="flex items-center justify-between border-b border-border px-3 py-2">
                  <p className="text-xs font-semibold">Notifikasi engine</p>
                  <span className="text-[10px] text-muted-foreground">
                    {engineAlerts.length} aktif
                  </span>
                </div>
                <div className="max-h-80 overflow-y-auto">
                  {engineAlerts.length > 0 ? (
                    engineAlerts.map((alert) => (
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
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                          <span>
                            <span className="block text-xs font-semibold">{alert.title}</span>
                            <span className="mt-1 line-clamp-2 block text-[11px] leading-4 text-muted-foreground">
                              {alert.message}
                            </span>
                          </span>
                        </span>
                      </button>
                    ))
                  ) : (
                    <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                      Tidak ada session engine yang perlu diperbarui.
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
                  Buka semua alert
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
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/20 text-primary font-bold text-xs">
                <Shield className="h-3.5 w-3.5" />
              </div>
            </button>

            {isUserOpen && (
              <div className="absolute right-0 mt-2 w-56 rounded-lg border border-border bg-card p-1 shadow-lg z-50 animate-fadeIn">
                <div className="px-3 py-2 border-b border-border">
                  <p className="text-xs font-semibold text-foreground truncate">
                    {user?.name || "Operator Agent"}
                  </p>
                  <p className="text-[10px] text-primary font-mono font-medium truncate">
                    Role: {role || "Operator"}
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
                    <LogOut className="h-3.5 w-3.5" /> Keluar Sesi (Logout)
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
          className="fixed right-4 top-16 z-[70] w-[min(24rem,calc(100vw-2rem))] rounded-md border border-amber-500/40 bg-popover p-3 shadow-xl"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{sessionNotice.title}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {sessionNotice.message}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 shrink-0"
              onClick={() => setSessionNotice(null)}
              aria-label="Tutup notifikasi"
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
