"use client";

import { LoadingState } from "../../../components/common/LoadingState";
import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { EngineSessionManagerView } from "../../../features/engine/components/EngineSessionManagerView";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function EngineSessionsPage() {
  const { activeWorkspace } = useWorkspaceStore();

  if (!activeWorkspace) return <LoadingState />;

  return (
    <PermissionGuard module="engine-sessions" action="engine.integration.manage">
      <div className="space-y-6">
        <PageHeader
          title="Engine Sessions"
          description={`Workspace: ${activeWorkspace.name}`}
        />
        <EngineSessionManagerView />
      </div>
    </PermissionGuard>
  );
}
