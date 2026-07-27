"use client";

import { LoadingState } from "../../../components/common/LoadingState";
import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { RoleInvestigationView } from "../../../features/investigation/components/RoleInvestigationView";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function InvestigationsPage() {
  const { activeWorkspace } = useWorkspaceStore();

  if (!activeWorkspace) return <LoadingState />;

  return (
    <PermissionGuard module="investigations">
      <div className="space-y-6">
        <PageHeader
          title="Modul Investigasi Media Sosial"
          description={`Workspace: ${activeWorkspace.name}`}
        />
        <RoleInvestigationView />
      </div>
    </PermissionGuard>
  );
}
