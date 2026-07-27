"use client";

import { Key, Monitor, Plus, RefreshCw, Unlock } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { KPICard } from "../../../components/common/KPICard";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { useInvestigations } from "../../investigation/hooks/useInvestigations";
import { useBrowser, useBrowserActions } from "../hooks/useBrowser";
import { BrowserSessionStatus } from "../types/browser.types";
import { BrowserSessionForm } from "./BrowserSessionForm";

function statusVariant(status: BrowserSessionStatus) {
  if (status === "offline") return "destructive";
  if (status === "leased") return "warning";
  if (status === "active") return "success";
  return "outline";
}

export function RoleBrowserView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const { can, getAccessLevel } = usePermission();
  const browserQuery = useBrowser(activeWorkspaceId);
  const investigationsQuery = useInvestigations(activeWorkspaceId);
  const accessLevel = getAccessLevel("browser");
  const [showSessionForm, setShowSessionForm] = useState(false);
  const actions = useBrowserActions(activeWorkspaceId ?? "");

  if (!activeWorkspaceId || browserQuery.isLoading) {
    return <LoadingState />;
  }

  if (browserQuery.isError) {
    return (
      <ErrorAlert
        title="Browser API belum tersedia"
        message={browserQuery.error.message}
        onRetry={() => browserQuery.refetch()}
      />
    );
  }

  const overview = browserQuery.data;
  const canCreateBrowserSession = can("browser.session.create");

  if (!overview) {
    return <LoadingState />;
  }

  if (overview.sessions.length === 0 && !showSessionForm) {
    return (
      <EmptyState
        icon={<Monitor className="h-10 w-10 text-muted-foreground" />}
        title="Belum ada browser session"
        description="Session browser workspace akan tampil setelah backend browser pool aktif."
        {...(canCreateBrowserSession
          ? { actionLabel: "Buka Sesi Browser", onAction: () => setShowSessionForm(true) }
          : {})}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Monitor className="h-6 w-6 text-primary" />
          <div>
            <h2 className="text-sm font-bold text-foreground">Browser Pool</h2>
            <p className="text-xs text-muted-foreground">Access level: {accessLevel}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can("browser.manage") && (
            <Button size="sm" className="gap-2 text-xs font-semibold">
              <Plus className="h-3.5 w-3.5" />
              Alokasi Pool
            </Button>
          )}
          {can("browser.session.create") && (
            <Button
              size="sm"
              variant="outline"
              className="gap-2 text-xs font-semibold"
              onClick={() => setShowSessionForm((visible) => !visible)}
            >
              <Key className="h-3.5 w-3.5" />
              Buka Sesi
            </Button>
          )}
        </div>
      </div>

      {showSessionForm ? (
        <BrowserSessionForm
          browsers={overview.browsers.filter(
            (browser) => browser.status.toLowerCase() === "available"
          )}
          investigations={investigationsQuery.data?.items ?? []}
          isSubmitting={actions.createMutation.isPending}
          onCancel={() => setShowSessionForm(false)}
          onSubmit={(values) =>
            actions.createMutation.mutate({
              browserId: values.browserId,
              investigationId: values.investigationId,
              ...(values.targetDomain ? { targetDomain: values.targetDomain } : {}),
            }, {
              onSuccess: () => setShowSessionForm(false),
            })
          }
        />
      ) : null}

      {actions.createMutation.error ||
      actions.restartMutation.error ||
      actions.releaseMutation.error ? (
        <ErrorAlert
          title="Aksi browser gagal"
          message={
            actions.createMutation.error?.message ??
            actions.restartMutation.error?.message ??
            actions.releaseMutation.error?.message ??
            "Unknown error"
          }
        />
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KPICard title="Total Profile" value={overview.total} icon={<Monitor className="h-4 w-4" />} />
        <KPICard title="Active" value={overview.active} icon={<Key className="h-4 w-4" />} />
        <KPICard title="Available" value={overview.available} icon={<Plus className="h-4 w-4" />} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-bold">Session Browser</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {overview.sessions.map((session) => (
            <div
              key={session.id}
              className="flex flex-col gap-3 rounded-lg border border-border bg-accent/20 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="font-semibold text-foreground">{session.name}</p>
                <p className="text-muted-foreground">
                  {session.targetDomain} - Owner {session.owner}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={statusVariant(session.status)}>{session.status}</Badge>
                {can("browser.restart") || can("browser.manage") ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-xs"
                    onClick={() => session.browserId && actions.restartMutation.mutate(session.browserId)}
                    disabled={actions.restartMutation.isPending || !session.browserId}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Restart
                  </Button>
                ) : null}
                {(can("browser.release") || can("browser.manage")) &&
                session.status === "leased" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-xs"
                    onClick={() => session.browserId && actions.releaseMutation.mutate(session.browserId)}
                    disabled={actions.releaseMutation.isPending || !session.browserId}
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    Release
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
