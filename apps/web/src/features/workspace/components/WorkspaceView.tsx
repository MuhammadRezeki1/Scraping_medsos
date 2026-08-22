"use client";

import { Building2, Plus, Search, UserPlus, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { useWorkspaceActions, useWorkspaceRegistry } from "../hooks/useWorkspaces";
import type { CreateWorkspaceInput } from "../types/workspace.types";

export function WorkspaceView() {
  const { activeWorkspaceId, addWorkspace } = useWorkspaceStore();
  const { can } = usePermission();
  const { workspaces, members } = useWorkspaceRegistry(activeWorkspaceId);
  const actions = useWorkspaceActions(activeWorkspaceId ?? "");
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [createInput, setCreateInput] = useState<CreateWorkspaceInput>({
    id: "",
    name: "",
    organization: "",
    plan: "Enterprise",
  });
  const [invite, setInvite] = useState({ email: "", role: "Analyst" });

  const filtered = useMemo(
    () =>
      (workspaces.data ?? []).filter((workspace) =>
        `${workspace.name} ${workspace.organization}`.toLowerCase().includes(search.toLowerCase()),
      ),
    [search, workspaces.data],
  );

  if (!activeWorkspaceId || workspaces.isLoading || members.isLoading) return <LoadingState />;
  if (workspaces.isError || members.isError) {
    return (
      <ErrorAlert
        title="Workspace tidak dapat dimuat"
        message={workspaces.error?.message ?? members.error?.message ?? "Unknown error"}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row">
        <div className="relative max-w-md flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari workspace"
            className="pl-9"
          />
        </div>
        {can("workspace.manage") && (
          <Button
            size="sm"
            className="gap-2 sm:ml-auto"
            onClick={() => setShowCreate((value) => !value)}
          >
            <Plus className="h-4 w-4" />
            Workspace
          </Button>
        )}
      </div>

      {showCreate && (
        <div className="grid gap-2 border-b border-border pb-4 md:grid-cols-4">
          <Input
            value={createInput.id}
            onChange={(event) =>
              setCreateInput({
                ...createInput,
                id: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""),
              })
            }
            placeholder="workspace-id"
          />
          <Input
            value={createInput.name}
            onChange={(event) => setCreateInput({ ...createInput, name: event.target.value })}
            placeholder="Workspace name"
          />
          <Input
            value={createInput.organization}
            onChange={(event) =>
              setCreateInput({ ...createInput, organization: event.target.value })
            }
            placeholder="Organization"
          />
          <Button
            disabled={
              !createInput.id ||
              !createInput.name ||
              !createInput.organization ||
              actions.create.isPending
            }
            onClick={() =>
              actions.create.mutate(createInput, {
                onSuccess: (workspace) => {
                  addWorkspace({ id: workspace.id, name: workspace.name });
                  setShowCreate(false);
                },
              })
            }
          >
            Simpan
          </Button>
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Building2 className="h-10 w-10 text-muted-foreground" />}
          title="Workspace tidak ditemukan"
          description="Tidak ada workspace assignment yang sesuai pencarian."
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {filtered.map((workspace) => (
            <Card key={workspace.id}>
              <CardContent className="space-y-4 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">{workspace.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {workspace.organization} · {workspace.id}
                    </p>
                  </div>
                  <Badge variant={workspace.status === "ACTIVE" ? "success" : "warning"}>
                    {workspace.status}
                  </Badge>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <p className="font-semibold">{workspace._count.users}</p>
                    <p className="text-muted-foreground">Members</p>
                  </div>
                  <div>
                    <p className="font-semibold">{workspace._count.investigations}</p>
                    <p className="text-muted-foreground">Cases</p>
                  </div>
                  <div>
                    <p className="font-semibold">{workspace._count.engines}</p>
                    <p className="text-muted-foreground">Engines</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Users className="h-4 w-4" /> Active Workspace Members
          </CardTitle>
          {can("workspace.member.manage") && (
            <Button
              size="sm"
              variant="outline"
              className="gap-2"
              onClick={() => setShowInvite((value) => !value)}
            >
              <UserPlus className="h-4 w-4" />
              Add member
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-2">
          {showInvite && (
            <div className="grid gap-2 border-b border-border pb-3 sm:grid-cols-[1fr_160px_auto]">
              <Input
                type="email"
                value={invite.email}
                onChange={(event) => setInvite({ ...invite, email: event.target.value })}
                placeholder="user@sios.local"
              />
              <select
                value={invite.role}
                onChange={(event) => setInvite({ ...invite, role: event.target.value })}
                className="h-9 rounded-md border border-input bg-background px-3 text-xs"
              >
                <option>Administrator</option>
                <option>Analyst</option>
              </select>
              <Button
                onClick={() =>
                  actions.invite.mutate(invite, { onSuccess: () => setShowInvite(false) })
                }
              >
                Tambahkan
              </Button>
            </div>
          )}
          {(members.data ?? []).map((membership) => (
            <div
              key={membership.userId}
              className="grid gap-2 border-b border-border py-3 text-xs last:border-0 sm:grid-cols-[1fr_220px_140px]"
            >
              <p className="font-semibold">{membership.user.name}</p>
              <p className="text-muted-foreground">{membership.user.email}</p>
              <Badge variant="outline" className="w-fit">
                {membership.role.name}
              </Badge>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
