"use client";

import { Activity, AlertCircle, Shield, CheckCircle2 } from "lucide-react";
import { Badge } from "../ui/badge";

interface MissionBannerProps {
  title: string;
  subtitle?: string;
  status?: "operational" | "active" | "degraded" | "alert";
  accessLevel?: string;
  workspaceName?: string | undefined;
}

export function MissionBanner({
  title,
  subtitle,
  status = "operational",
  accessLevel,
  workspaceName,
}: MissionBannerProps) {
  return (
    <div className="relative overflow-hidden rounded-md border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-md border border-primary/20 bg-primary/10 text-primary">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-tight text-foreground sm:text-lg">{title}</h1>
              {status === "operational" && (
                <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-500 gap-1 text-[10px]">
                  <CheckCircle2 className="h-3 w-3" /> READY
                </Badge>
              )}
              {status === "active" && (
                <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary gap-1 text-[10px]">
                  <Activity className="h-3 w-3 animate-pulse" /> LIVE MISSION
                </Badge>
              )}
              {status === "alert" && (
                <Badge variant="destructive" className="gap-1 text-[10px]">
                  <AlertCircle className="h-3 w-3" /> ALERT ACTIVE
                </Badge>
              )}
            </div>
            {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {workspaceName && (
            <span className="font-mono text-[11px] text-muted-foreground bg-muted/50 px-2 py-1 rounded border border-border">
              WS: <strong className="text-foreground">{workspaceName}</strong>
            </span>
          )}
          {accessLevel && (
            <span className="font-mono text-[11px] text-muted-foreground bg-muted/50 px-2 py-1 rounded border border-border">
              LEVEL: <strong className="text-primary">{accessLevel.toUpperCase()}</strong>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
