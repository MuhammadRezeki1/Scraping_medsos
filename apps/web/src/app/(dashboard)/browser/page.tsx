"use client";

import { LoadingState } from "../../../components/common/LoadingState";
import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { RoleBrowserView } from "../../../features/browser/components/RoleBrowserView";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function BrowserPage() {
  const { activeWorkspace } = useWorkspaceStore();

  if (!activeWorkspace) return <LoadingState />;

  return (
    <PermissionGuard module="browser">
      <div className="space-y-6">
        <PageHeader
          title="Modul Browser Pool & Profile Management"
          description={`Workspace: ${activeWorkspace.name}`}
        />
        <RoleBrowserView />
      </div>
    </PermissionGuard>
  );
}
