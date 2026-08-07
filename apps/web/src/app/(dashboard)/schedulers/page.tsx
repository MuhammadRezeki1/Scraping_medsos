"use client";

import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { SchedulerView } from "../../../features/scheduler/components/SchedulerView";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function SchedulersPage() {
  const { activeWorkspace } = useWorkspaceStore();
  return (
    <PermissionGuard module="schedulers">
      <PageHeader
        title="Scheduled Collection"
        description={`Pemantauan issue otomatis lintas platform, analisis AI, dan riwayat eksekusi untuk ${activeWorkspace?.name ?? "workspace"}`}
      />
      <SchedulerView />
    </PermissionGuard>
  );
}
