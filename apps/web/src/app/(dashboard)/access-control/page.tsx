"use client";

import { PageHeader } from "../../../components/common/PageHeader";
import { AccessControlView } from "../../../features/access-control/components/AccessControlView";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";

export default function AccessControlPage() {
  return (
    <PermissionGuard module="access-control">
      <PageHeader title="Access Control" description="Workspace roles dan permission policies" />
      <AccessControlView />
    </PermissionGuard>
  );
}
