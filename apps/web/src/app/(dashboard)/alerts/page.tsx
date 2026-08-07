"use client";

import { PageHeader } from "../../../components/common/PageHeader";
import { AlertView } from "../../../features/alert/components/AlertView";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function AlertsPage() {
  const { activeWorkspace } = useWorkspaceStore();
  return (
    <PermissionGuard module="alerts">
      <PageHeader
        title="Realtime Alerts"
        description={`Notifikasi cookie/session, rate limit, dan gangguan operasional untuk ${activeWorkspace?.name ?? "workspace"}`}
      />
      <AlertView />
    </PermissionGuard>
  );
}
