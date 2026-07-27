"use client";

import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { WorkspaceView } from "../../../features/workspace/components/WorkspaceView";

export default function WorkspacesPage() {
  return (
    <PermissionGuard module="workspaces">
      <PageHeader title="Workspaces" description="Tenant boundary, membership, dan resource allocation" />
      <WorkspaceView />
    </PermissionGuard>
  );
}
