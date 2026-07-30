"use client";

import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { RoleReportView } from "../../../features/report/components/RoleReportView";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function ReportsPage() {
  const { activeWorkspace } = useWorkspaceStore();

  return (
    <PermissionGuard module="reports">
      <PageHeader
        title="Reports"
        description={`Penyusunan, analisis, dan publikasi laporan intelijen untuk ${activeWorkspace?.name ?? "workspace"}`}
      />
      <RoleReportView />
    </PermissionGuard>
  );
}
