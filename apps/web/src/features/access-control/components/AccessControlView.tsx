"use client";

import { KeyRound, Plus, Search, ShieldCheck, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import { Card, CardContent } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { useAccessControl, useAccessControlActions } from "../hooks/useAccessControl";

export function AccessControlView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const { can } = usePermission();
  const { roles, permissions } = useAccessControl(activeWorkspaceId);
  const actions = useAccessControlActions(activeWorkspaceId ?? "");
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[] | null>(null);
  const [search, setSearch] = useState("");
  const [newRole, setNewRole] = useState("");
  const [newPermission, setNewPermission] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    name: string;
    users: number;
  } | null>(null);

  const effectiveRoleId = selectedRoleId || roles.data?.[0]?.id || "";
  const selectedRole = roles.data?.find(({ id }) => id === effectiveRoleId);
  const permissionSelection =
    selectedPermissions ?? selectedRole?.permissions.map(({ permission }) => permission.name) ?? [];

  const filteredPermissions = useMemo(
    () =>
      (permissions.data ?? []).filter((permission) =>
        permission.name.toLowerCase().includes(search.toLowerCase()),
      ),
    [permissions.data, search],
  );

  if (!activeWorkspaceId || roles.isLoading || permissions.isLoading) return <LoadingState />;
  if (roles.isError || permissions.isError) {
    return (
      <ErrorAlert
        title="RBAC tidak dapat dimuat"
        message={roles.error?.message ?? permissions.error?.message ?? "Unknown error"}
      />
    );
  }

  const toggle = (name: string) =>
    setSelectedPermissions(
      permissionSelection.includes(name)
        ? permissionSelection.filter((permission) => permission !== name)
        : [...permissionSelection, name],
    );

  return (
    <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
      <section className="space-y-3 border-r-0 border-border lg:border-r lg:pr-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold">Roles</h2>
        </div>
        {can("role.manage") && (
          <div className="flex gap-2">
            <Input
              value={newRole}
              onChange={(event) => setNewRole(event.target.value)}
              placeholder="New role"
            />
            <Button
              size="icon"
              title="Create role"
              disabled={!newRole}
              onClick={() =>
                actions.createRole.mutate(newRole, { onSuccess: () => setNewRole("") })
              }
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        )}
        {actions.createRole.error ? (
          <ErrorAlert title="Role gagal dibuat" message={actions.createRole.error.message} />
        ) : null}
        {actions.deleteRole.error ? (
          <ErrorAlert title="Role gagal dihapus" message={actions.deleteRole.error.message} />
        ) : null}
        {(roles.data ?? []).map((role) => {
          const protectedRole = role.name === "Administrator" || role.name === "Analyst";
          return (
            <div key={role.id} className="flex gap-2">
              <button
                onClick={() => {
                  setSelectedRoleId(role.id);
                  setSelectedPermissions(null);
                }}
                className={`flex min-w-0 flex-1 items-center justify-between rounded-md border p-3 text-left text-xs ${effectiveRoleId === role.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent"}`}
              >
                <span className="truncate font-semibold">{role.name}</span>
                <Badge variant="outline">{role.permissions.length}</Badge>
              </button>
              {can("role.manage") && !protectedRole ? (
                <Button
                  size="icon"
                  variant="outline"
                  title={`Hapus role ${role.name}`}
                  disabled={actions.deleteRole.isPending}
                  onClick={() => {
                    actions.deleteRole.reset();
                    setDeleteTarget({
                      id: role.id,
                      name: role.name,
                      users: Math.max(role._count.users, role._count.memberships),
                    });
                  }}
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              ) : null}
            </div>
          );
        })}
      </section>

      <section className="space-y-4">
        <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row">
          <div className="relative max-w-md flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari permission"
              className="pl-9"
            />
          </div>
          {can("permission.manage") && (
            <div className="flex gap-2">
              <Input
                value={newPermission}
                onChange={(event) => setNewPermission(event.target.value)}
                placeholder="resource.action"
              />
              <Button
                size="icon"
                title="Create permission"
                disabled={!newPermission}
                onClick={() =>
                  actions.createPermission.mutate(newPermission, {
                    onSuccess: () => setNewPermission(""),
                  })
                }
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>

        {!selectedRole ? (
          <EmptyState
            icon={<KeyRound className="h-10 w-10 text-muted-foreground" />}
            title="Pilih role"
            description="Pilih role untuk memeriksa permission efektif."
          />
        ) : (
          <>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold">{selectedRole.name}</h2>
                <p className="text-xs text-muted-foreground">
                  {Math.max(selectedRole._count.users, selectedRole._count.memberships)} users
                  assigned
                </p>
              </div>
              {can("role.manage") && (
                <Button
                  size="sm"
                  disabled={actions.updatePermissions.isPending || permissionSelection.length === 0}
                  onClick={() =>
                    actions.updatePermissions.mutate({
                      roleId: selectedRole.id,
                      permissions: permissionSelection,
                    })
                  }
                >
                  Save permissions
                </Button>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {filteredPermissions.map((permission) => (
                <Card key={permission.id}>
                  <CardContent className="flex items-center gap-3 p-3">
                    <input
                      type="checkbox"
                      checked={permissionSelection.includes(permission.name)}
                      onChange={() => toggle(permission.name)}
                      disabled={!can("role.manage")}
                      className="h-4 w-4"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs font-semibold">{permission.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {permission.description ?? "Deterministic RBAC permission"}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </>
        )}
      </section>
      <AlertDialog
        open={Boolean(deleteTarget)}
        title="Hapus role?"
        description={
          deleteTarget
            ? `${deleteTarget.name} akan dihapus permanen.${deleteTarget.users > 0 ? ` ${deleteTarget.users} user terkait akan dipindahkan ke Analyst.` : ""}`
            : ""
        }
        confirmLabel="Hapus Role"
        tone="destructive"
        loading={actions.deleteRole.isPending}
        onOpenChange={(open) => {
          if (!open && !actions.deleteRole.isPending) setDeleteTarget(null);
        }}
        onConfirm={() => {
          if (!deleteTarget) return;
          actions.deleteRole.mutate(deleteTarget.id, {
            onSuccess: () => {
              setSelectedRoleId("");
              setSelectedPermissions(null);
              setDeleteTarget(null);
            },
          });
        }}
      />
    </div>
  );
}
