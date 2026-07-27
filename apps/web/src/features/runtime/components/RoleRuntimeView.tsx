"use client";

import { Activity, Power, RefreshCw, Server } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { KPICard } from "../../../components/common/KPICard";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Progress } from "../../../components/ui/progress";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { useRuntime, useRuntimeActions } from "../hooks/useRuntime";
import { RuntimeNodeStatus } from "../types/runtime.types";
import { RuntimeCreateForm } from "./RuntimeCreateForm";

function statusVariant(status: RuntimeNodeStatus) {
  if (status === "failed" || status === "offline") return "destructive";
  if (status === "busy") return "warning";
  if (status === "online") return "success";
  return "outline";
}

export function RoleRuntimeView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const { can, getAccessLevel } = usePermission();
  const runtimeQuery = useRuntime(activeWorkspaceId);
  const accessLevel = getAccessLevel("runtime");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const actions = useRuntimeActions(activeWorkspaceId ?? "");

  if (!activeWorkspaceId || runtimeQuery.isLoading) {
    return <LoadingState />;
  }

  if (runtimeQuery.isError) {
    return (
      <ErrorAlert
        title="Runtime API belum tersedia"
        message={runtimeQuery.error.message}
        onRetry={() => runtimeQuery.refetch()}
      />
    );
  }

  const overview = runtimeQuery.data;

  if (!overview) {
    return <LoadingState />;
  }

  if (overview.nodes.length === 0 && !showCreateForm) {
    return (
      <EmptyState
        icon={<Server className="h-10 w-10 text-muted-foreground" />}
        title="Belum ada node runtime"
        description="Status worker akan tampil setelah service runtime mengirim data workspace."
        {...(can("runtime.configure")
          ? { actionLabel: "Daftarkan Runtime", onAction: () => setShowCreateForm(true) }
          : {})}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Activity className="h-6 w-6 text-primary" />
          <div>
            <h2 className="text-sm font-bold text-foreground">Runtime Cluster</h2>
            <p className="text-xs text-muted-foreground">Access level: {accessLevel}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can("runtime.configure") && (
            <Button
              size="sm"
              className="gap-2 text-xs font-semibold"
              onClick={() => setShowCreateForm((visible) => !visible)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-sync Cluster
            </Button>
          )}
          {can("runtime.restart.own") && <Badge variant="warning">Own jobs restart</Badge>}
          {can("runtime.restart") && <Badge variant="info">Full restart</Badge>}
        </div>
      </div>

      {showCreateForm ? (
        <RuntimeCreateForm
          isSubmitting={actions.createMutation.isPending}
          onCancel={() => setShowCreateForm(false)}
          onSubmit={(values) =>
            actions.createMutation.mutate(
              {
                code: values.code,
                name: values.name,
                ...(values.cpuPercent !== undefined
                  ? { cpuPercent: values.cpuPercent }
                  : {}),
                ...(values.memoryPercent !== undefined
                  ? { memoryPercent: values.memoryPercent }
                  : {}),
              },
              { onSuccess: () => setShowCreateForm(false) }
            )
          }
        />
      ) : null}

      {actions.createMutation.error || actions.restartMutation.error ? (
        <ErrorAlert
          title="Aksi runtime gagal"
          message={
            actions.createMutation.error?.message ??
            actions.restartMutation.error?.message ??
            "Unknown error"
          }
        />
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KPICard title="Total Node" value={overview.total} icon={<Server className="h-4 w-4" />} />
        <KPICard title="Running" value={overview.running} icon={<Activity className="h-4 w-4" />} />
        <KPICard title="Failed" value={overview.failed} icon={<Power className="h-4 w-4" />} isPositive={overview.failed === 0} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-bold">Node Worker Runtime</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {overview.nodes.map((node) => (
            <div
              key={node.id}
              className="grid gap-3 rounded-lg border border-border bg-accent/20 p-3 text-xs lg:grid-cols-[1fr_180px_180px_auto]"
            >
              <div>
                <p className="font-semibold text-foreground">{node.name}</p>
                <p className="text-muted-foreground">{node.activeJobs} active jobs</p>
              </div>
              <div>
                <p className="mb-1 text-muted-foreground">CPU {node.cpuPercent}%</p>
                <Progress value={node.cpuPercent} />
              </div>
              <div>
                <p className="mb-1 text-muted-foreground">Memory {node.memoryPercent}%</p>
                <Progress value={node.memoryPercent} />
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={statusVariant(node.status)}>{node.status}</Badge>
                {(can("runtime.restart") || can("runtime.restart.own")) && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-xs"
                    onClick={() => actions.restartMutation.mutate(node.id)}
                    disabled={actions.restartMutation.isPending}
                  >
                    <Power className="h-3.5 w-3.5" />
                    Restart
                  </Button>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
