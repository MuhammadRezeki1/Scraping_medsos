"use client";

import {
  BarChart3,
  Eye,
  FileText,
  Pause,
  Play,
  Plus,
  Search,
  Square,
} from "lucide-react";
import { useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { KPICard } from "../../../components/common/KPICard";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import {
  useInvestigationActions,
  useInvestigations,
} from "../hooks/useInvestigations";
import { InvestigationStatus } from "../types/investigation.types";
import { InvestigationCreateForm } from "./InvestigationCreateForm";
import { GlassPanel } from "../../../components/enterprise/GlassPanel";
import { MissionBanner } from "../../../components/enterprise/MissionBanner";

function statusVariant(status: InvestigationStatus) {
  if (status === "failed") return "destructive";
  if (status === "running") return "info";
  if (status === "paused") return "warning";
  if (status === "completed") return "success";
  return "outline";
}

export function RoleInvestigationView() {
  const { activeWorkspaceId, activeWorkspace } = useWorkspaceStore();
  const { can, getAccessLevel } = usePermission();
  const investigationsQuery = useInvestigations(activeWorkspaceId);
  const accessLevel = getAccessLevel("investigations");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [alertState, setAlertState] = useState<{ open: boolean; title: string; desc: string; tone: "default" | "success" | "destructive" }>({ open: false, title: "", desc: "", tone: "default" });
  const actions = useInvestigationActions(activeWorkspaceId ?? "");

  if (!activeWorkspaceId || investigationsQuery.isLoading) {
    return <LoadingState />;
  }

  if (investigationsQuery.isError) {
    return (
      <ErrorAlert
        title="Investigation API belum tersedia"
        message={investigationsQuery.error.message}
        onRetry={() => investigationsQuery.refetch()}
      />
    );
  }

  const overview = investigationsQuery.data;
  const canCreateInvestigation = can("investigation.create");
  const actionError =
    actions.createMutation.error?.message ||
    actions.runMutation.error?.message ||
    actions.pauseMutation.error?.message ||
    actions.stopMutation.error?.message;

  if (!overview) {
    return <LoadingState />;
  }

  if (overview.items.length === 0 && !showCreateForm) {
    return (
      <EmptyState
        icon={<Search className="h-10 w-10 text-muted-foreground" />}
        title="Belum ada investigasi"
        description="Investigasi workspace akan muncul setelah backend mengirim daftar kasus."
        {...(canCreateInvestigation
          ? { actionLabel: "Buat Investigasi", onAction: () => setShowCreateForm(true) }
          : {})}
      />
    );
  }

  const selectedItem = overview.items.find((item) => item.id === selectedId) || overview.items[0];

  return (
    <div className="space-y-5">
      <MissionBanner
        title="Investigations Operations Center"
        subtitle="Active target tracking, OSINT case file management, and actor surveillance"
        status="operational"
        accessLevel={accessLevel}
        workspaceName={activeWorkspace?.name}
      />

      <div className="flex flex-col gap-3 rounded-md border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Search className="h-4 w-4 text-primary" />
          <span className="text-xs font-bold text-foreground">Controls & Actions</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {can("investigation.create") && (
            <Button
              size="sm"
              className="gap-2 text-xs font-semibold h-8"
              onClick={() => setShowCreateForm((visible) => !visible)}
            >
              <Plus className="h-3.5 w-3.5" />
              Buat Investigasi
            </Button>
          )}
          {can("data.export") && (
            <Button size="sm" variant="outline" className="gap-2 text-xs font-semibold h-8">
              <FileText className="h-3.5 w-3.5" />
              Ekspor Bukti
            </Button>
          )}
        </div>
      </div>

      {showCreateForm ? (
        <InvestigationCreateForm
          isSubmitting={actions.createMutation.isPending}
          onCancel={() => setShowCreateForm(false)}
          onSubmit={(values) =>
            actions.createMutation.mutate(
              {
                title: values.title,
                platform: values.platform,
                target: values.target,
                ...(values.description ? { description: values.description } : {}),
              },
              { 
                onSuccess: () => {
                  setShowCreateForm(false);
                  setAlertState({ open: true, title: "Berhasil", desc: "Investigasi baru berhasil dibuat.", tone: "success" });
                } 
              }
            )
          }
        />
      ) : null}

      {actionError ? <ErrorAlert title="Aksi investigasi gagal" message={actionError} /> : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KPICard title="Total Cases" value={overview.total} icon={<Eye className="h-4 w-4 text-primary" />} />
        <KPICard title="Active Tracking" value={overview.active} icon={<Play className="h-4 w-4 text-emerald-400" />} />
        <KPICard title="Completed Intelligence" value={overview.completed} icon={<BarChart3 className="h-4 w-4 text-blue-400" />} />
        <KPICard title="Collected Evidence" value={overview.evidenceCount} icon={<FileText className="h-4 w-4 text-purple-400" />} />
      </div>

      {/* Split-View Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Left: Cases List (1 column) */}
        <GlassPanel className="p-3 space-y-2">
          <div className="flex items-center justify-between pb-2 border-b border-border">
            <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-muted-foreground">
              Target Cases ({overview.items.length})
            </h3>
          </div>
          <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
            {overview.items.map((item) => (
              <div
                key={item.id}
                onClick={() => setSelectedId(item.id)}
                className={`p-2.5 rounded-md border text-xs cursor-pointer transition-all ${
                  selectedItem?.id === item.id
                    ? "border-primary bg-primary/10 shadow-sm"
                    : "border-border bg-card/60 hover:bg-accent"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-bold text-foreground truncate">{item.title}</span>
                  <Badge variant={statusVariant(item.status)} className="text-[9px]">
                    {item.status}
                  </Badge>
                </div>
                <div className="flex items-center justify-between text-[10px] text-muted-foreground font-mono">
                  <span>{item.platform}</span>
                  <span className="truncate">{item.target}</span>
                </div>
              </div>
            ))}
          </div>
        </GlassPanel>

        {/* Right: Detailed Case Workspace (2 columns) */}
        <div className="lg:col-span-2 space-y-3">
          {selectedItem ? (
            <GlassPanel className="p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-foreground">{selectedItem.title}</h3>
                    <Badge variant={statusVariant(selectedItem.status)}>{selectedItem.status}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5 font-mono">
                    Target: <strong className="text-foreground">{selectedItem.target}</strong> ({selectedItem.platform})
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {can("investigation.run") &&
                  ["draft", "ready", "paused", "failed"].includes(selectedItem.status) && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1 text-xs"
                      onClick={() => actions.runMutation.mutate(selectedItem.id, {
                        onSuccess: () => setAlertState({ open: true, title: "Investigasi Dijalankan", desc: `Investigasi "${selectedItem.title}" mulai berjalan.`, tone: "success" })
                      })}
                      disabled={actions.runMutation.isPending}
                    >
                      <Play className="h-3.5 w-3.5 text-emerald-400" /> Run
                    </Button>
                  )}
                  {can("investigation.pause") && selectedItem.status === "running" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1 text-xs"
                      onClick={() => actions.pauseMutation.mutate(selectedItem.id, {
                        onSuccess: () => setAlertState({ open: true, title: "Investigasi Dijeda", desc: `Investigasi "${selectedItem.title}" telah dijeda.`, tone: "success" })
                      })}
                      disabled={actions.pauseMutation.isPending}
                    >
                      <Pause className="h-3.5 w-3.5 text-amber-400" /> Pause
                    </Button>
                  )}
                  {can("investigation.stop") && selectedItem.status === "running" && (
                    <Button
                      size="sm"
                      variant="destructive"
                      className="h-8 gap-1 text-xs"
                      onClick={() => actions.stopMutation.mutate(selectedItem.id, {
                        onSuccess: () => setAlertState({ open: true, title: "Investigasi Dihentikan", desc: `Investigasi "${selectedItem.title}" telah dihentikan.`, tone: "success" })
                      })}
                      disabled={actions.stopMutation.isPending}
                    >
                      <Square className="h-3.5 w-3.5" /> Stop
                    </Button>
                  )}
                </div>
              </div>

              {/* Case Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-xs">
                <div className="p-2 rounded bg-muted/40 border border-border">
                  <span className="text-[10px] text-muted-foreground block uppercase">Platform</span>
                  <span className="font-bold text-foreground">{selectedItem.platform}</span>
                </div>
                <div className="p-2 rounded bg-muted/40 border border-border">
                  <span className="text-[10px] text-muted-foreground block uppercase">Target Handle</span>
                  <span className="font-bold text-foreground truncate block">{selectedItem.target}</span>
                </div>
                <div className="p-2 rounded bg-muted/40 border border-border col-span-2 sm:col-span-1">
                  <span className="text-[10px] text-muted-foreground block uppercase">Updated</span>
                  <span className="font-bold text-foreground">{selectedItem.updatedAt}</span>
                </div>
              </div>
            </GlassPanel>
          ) : (
            <GlassPanel className="p-8 text-center text-muted-foreground text-xs">
              Pilih kasus di sebelah kiri untuk melihat rincian operasional.
            </GlassPanel>
          )}
        </div>
      </div>

      <AlertDialog
        open={alertState.open}
        onOpenChange={(open) => setAlertState(prev => ({ ...prev, open }))}
        title={alertState.title}
        description={alertState.desc}
        tone={alertState.tone}
        confirmLabel="Tutup"
        hideCancel
        onConfirm={() => setAlertState(prev => ({ ...prev, open: false }))}
      />
    </div>
  );
}
