"use client";

import Link from "next/link";
import { LoadingState } from "../../../components/common/LoadingState";
import { PageHeader } from "../../../components/common/PageHeader";
import { Button } from "../../../components/ui/button";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { usePermission } from "../../../features/auth/hooks/usePermission";
import { RoleEngineView } from "../../../features/engine/components/RoleEngineView";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function EnginesPage() {
  const { activeWorkspace } = useWorkspaceStore();
  const { can } = usePermission();

  if (!activeWorkspace) return <LoadingState />;

  return (
    <PermissionGuard module="engines">
      <div className="space-y-6">
        <PageHeader
          title="Modul Engine Registry & Orchestrator"
          description={`Workspace: ${activeWorkspace.name}`}
          action={
            can("engine.integration.manage") ? (
              <Link href="/engine-sessions">
                <Button size="sm" variant="outline">Sessions</Button>
              </Link>
            ) : null
          }
        />
        <RoleEngineView />
      </div>
    </PermissionGuard>
  );
}
