"use client";

import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { LoadingState } from "../../../components/common/LoadingState";
import { PageHeader } from "../../../components/common/PageHeader";
import { Button } from "../../../components/ui/button";
import { RoleDashboard } from "../../../features/dashboard/components/RoleDashboard";
import { useAuth } from "../../../features/auth/hooks/useAuth";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function DashboardPage() {
  const { activeWorkspace, activeWorkspaceId } = useWorkspaceStore();
  const { user, role } = useAuth();
  const queryClient = useQueryClient();

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: ["workspace", activeWorkspaceId] });
  };

  if (!activeWorkspace || !activeWorkspaceId) {
    return <LoadingState />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Dashboard Sektor: ${activeWorkspace.name}`}
        description={`Pengguna: ${user?.name || "Operator"} (${role}) - Workspace Scope ID: ${activeWorkspace.id}`}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            className="gap-2 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Segarkan Data
          </Button>
        }
      />

      <RoleDashboard />
    </div>
  );
}
