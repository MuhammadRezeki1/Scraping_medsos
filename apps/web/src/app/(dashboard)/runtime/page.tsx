"use client";

import { LoadingState } from "../../../components/common/LoadingState";
import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { RoleRuntimeView } from "../../../features/runtime/components/RoleRuntimeView";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function RuntimePage() {
  const { activeWorkspace } = useWorkspaceStore();

  if (!activeWorkspace) return <LoadingState />;

  return (
    <PermissionGuard module="runtime">
      <div className="space-y-6">
        <PageHeader
          title="Modul Runtime & Cluster Worker"
          description={`Workspace: ${activeWorkspace.name}`}
        />
        <RoleRuntimeView />
      </div>
    </PermissionGuard>
  );
}
