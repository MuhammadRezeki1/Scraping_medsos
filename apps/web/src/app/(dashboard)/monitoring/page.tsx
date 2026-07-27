"use client";

import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { MonitoringView } from "../../../features/monitoring/components/MonitoringView";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function MonitoringPage() {
  const { activeWorkspace } = useWorkspaceStore();
  return (
    <PermissionGuard module="monitoring">
      <PageHeader
        title="Monitoring"
        description={`Hasil scraping per tanggal dan kesehatan sistem untuk ${activeWorkspace?.name ?? "workspace"}`}
      />
      <MonitoringView />
    </PermissionGuard>
  );
}
