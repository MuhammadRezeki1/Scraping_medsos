"use client";

import { LoadingState } from "../../../components/common/LoadingState";
import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { RoleSettingsView } from "../../../features/settings/components/RoleSettingsView";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function SettingsPage() {
  const { activeWorkspace } = useWorkspaceStore();

  if (!activeWorkspace) return <LoadingState />;

  return (
    <PermissionGuard module="settings">
      <div className="space-y-6">
        <PageHeader
          title="Modul Pengaturan & Preferensi Sistem"
          description={`Workspace: ${activeWorkspace.name}`}
        />
        <RoleSettingsView />
      </div>
    </PermissionGuard>
  );
}
