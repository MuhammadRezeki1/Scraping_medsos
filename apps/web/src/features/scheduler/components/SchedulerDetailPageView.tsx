"use client";

import { useMutation } from "@tanstack/react-query";
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  CalendarClock,
  Download,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { LoadingState } from "../../../components/common/LoadingState";
import { Button, buttonVariants } from "../../../components/ui/button";
import { PermissionGuard } from "../../auth/components/PermissionGuard";
import { usePermission } from "../../auth/hooks/usePermission";
import { downloadJson, jsonFilename } from "../../../lib/download-json";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { useScheduler } from "../hooks/useSchedulers";
import { SchedulerDetail } from "./SchedulerView";
import { schedulerService } from "../services/scheduler.service";

export function SchedulerDetailPageView({ schedulerId }: { schedulerId: string }) {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const workspace = useWorkspaceStore((state) => state.activeWorkspace);
  const scheduler = useScheduler(workspaceId, schedulerId);
  const { can } = usePermission();
  const exportSchedule = useMutation({
    mutationFn: () => schedulerService.exportAll(schedulerId),
    onSuccess: (data) =>
      downloadJson(jsonFilename(`schedule-${scheduler.data?.name ?? schedulerId}`), data),
  });

  return (
    <PermissionGuard module="schedulers">
      {!workspaceId || scheduler.isLoading ? (
        <LoadingState />
      ) : scheduler.isError ? (
        <div className="rounded-xl border border-destructive/50 bg-destructive/10 p-5">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
              <div>
                <h1 className="font-bold text-destructive">
                  Detail pantauan harian tidak tersedia
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  {scheduler.error.message.includes("not found")
                    ? "Pantauan ini sudah dihapus atau diganti. Gunakan daftar pantauan terbaru agar tidak membuka tautan lama."
                    : scheduler.error.message}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link
                href="/schedulers"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                <ArrowLeft className="mr-2 h-4 w-4" />
                Daftar terbaru
              </Link>
              <Button variant="outline" size="sm" onClick={() => void scheduler.refetch()}>
                <RefreshCw className="mr-2 h-4 w-4" />
                Coba lagi
              </Button>
            </div>
          </div>
        </div>
      ) : scheduler.data ? (
        <div className="space-y-5">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div className="flex items-center gap-3">
              <Link
                href="/schedulers"
                title="Back to Scheduled Collection"
                className="flex h-9 w-9 items-center justify-center rounded-md border border-input hover:bg-accent"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <div>
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-5 w-5 text-primary" />
                  <h1 className="text-xl font-bold">{scheduler.data.name}</h1>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Scheduled Collection | Workspace{" "}
                  {workspace?.name ?? "Primary Intelligence Workspace"}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {(can("data.export") || can("report.export")) && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2"
                  title="Unduh konfigurasi, laporan, dan posting final Schedule"
                  disabled={exportSchedule.isPending}
                  onClick={() => exportSchedule.mutate()}
                >
                  {exportSchedule.isPending ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  {exportSchedule.isPending ? "Menyiapkan..." : "Download JSON"}
                </Button>
              )}
              <Button
                variant="outline"
                size="icon"
                title="Muat ulang detail"
                onClick={() => void scheduler.refetch()}
              >
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
          </header>

          {scheduler.data.deletedAt ? (
            <div className="flex gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
              <Archive className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
              <div>
                <p className="text-sm font-semibold text-foreground">Arsip pantauan harian</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Schedule ini sudah tidak aktif. Konfigurasi, hasil scraping, dan laporan lama
                  tetap tersedia dalam mode baca.
                </p>
              </div>
            </div>
          ) : null}

          {exportSchedule.isError && (
            <p className="text-xs text-red-400">
              Export JSON gagal: {exportSchedule.error.message}
            </p>
          )}

          <SchedulerDetail
            item={scheduler.data}
            workspaceId={workspaceId}
            readOnly={Boolean(scheduler.data.deletedAt)}
          />
        </div>
      ) : null}
    </PermissionGuard>
  );
}
