"use client";

import { useEffect, useState } from "react";
import { Search, Cpu, FileText, Activity, Settings } from "lucide-react";
import { useRouter } from "next/navigation";
import { usePermission } from "../../features/auth/hooks/usePermission";
import type { ModuleName } from "../../features/auth/services/permission.service";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const router = useRouter();
  const { canAccessModule } = usePermission();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
      if (e.key === "Escape" && open) {
        onOpenChange(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onOpenChange]);

  if (!open) return null;

  const COMMANDS = [
    {
      title: "Dashboard Overview",
      icon: Activity,
      href: "/dashboard",
      group: "Operations",
      module: "dashboard",
    },
    {
      title: "Investigations Workspace",
      icon: Search,
      href: "/investigations",
      group: "Operations",
      module: "investigations",
    },
    {
      title: "Reports & Intelligence",
      icon: FileText,
      href: "/reports",
      group: "Operations",
      module: "reports",
    },
    {
      title: "Engine Control Center",
      icon: Cpu,
      href: "/engines",
      group: "Execution",
      module: "engines",
    },
    {
      title: "System Settings",
      icon: Settings,
      href: "/settings",
      group: "Administration",
      module: "settings",
    },
  ];

  const filteredCommands = COMMANDS.filter(
    (cmd) =>
      canAccessModule(cmd.module as ModuleName) &&
      cmd.title.toLowerCase().includes(query.toLowerCase()),
  );

  const handleSelect = (href: string) => {
    router.push(href);
    onOpenChange(false);
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center bg-black/60 pt-20 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-xl rounded-xl border border-border bg-card shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
        <div className="flex items-center border-b border-border px-3.5 py-3">
          <Search className="h-4 w-4 text-muted-foreground mr-2.5" />
          <input
            type="text"
            className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            placeholder="Type a command or search..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
          <kbd className="hidden sm:inline-flex items-center gap-1 rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 text-xs">
          {filteredCommands.length === 0 ? (
            <div className="py-6 text-center text-muted-foreground">
              No matching commands found.
            </div>
          ) : (
            <div className="space-y-1">
              {filteredCommands.map((cmd, idx) => {
                const Icon = cmd.icon;
                return (
                  <button
                    key={idx}
                    onClick={() => handleSelect(cmd.href)}
                    className="w-full flex items-center justify-between p-2.5 rounded-md text-left hover:bg-accent hover:text-foreground transition-colors group"
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors" />
                      <span className="font-medium text-foreground">{cmd.title}</span>
                    </div>
                    <span className="text-[10px] font-mono text-muted-foreground uppercase">
                      {cmd.group}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
