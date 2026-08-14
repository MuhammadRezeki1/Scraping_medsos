"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { userSchema, UserFormValues } from "../schemas/user.schema";
import { useUserManagement } from "../hooks/useSettings";

interface UserManagementPanelProps {
  workspaceId: string;
  currentUserId: string | null;
  onClose: () => void;
}

export function UserManagementPanel({
  workspaceId,
  currentUserId,
  onClose,
}: UserManagementPanelProps) {
  const { usersQuery, createMutation, deleteMutation } = useUserManagement(workspaceId, true);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    name: string;
    email: string;
  } | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<UserFormValues>({
    resolver: zodResolver(userSchema),
    defaultValues: { role: "Viewer" },
  });

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-sm">User Management</CardTitle>
        <Button size="sm" variant="outline" onClick={onClose}>
          Tutup
        </Button>
      </CardHeader>
      <CardContent className="space-y-5">
        <form
          className="grid gap-3 md:grid-cols-2 xl:grid-cols-5"
          onSubmit={handleSubmit((values) =>
            createMutation.mutate(values, { onSuccess: () => reset() }),
          )}
        >
          <div className="space-y-2">
            <Label htmlFor="user-name">Nama</Label>
            <Input id="user-name" {...register("name")} />
            {errors.name ? <p className="text-xs text-destructive">{errors.name.message}</p> : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="user-email">Email</Label>
            <Input id="user-email" type="email" {...register("email")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="user-password">Password awal</Label>
            <Input id="user-password" type="password" {...register("password")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="user-role">Role</Label>
            <select
              id="user-role"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              {...register("role")}
            >
              <option value="Owner">Owner</option>
              <option value="Administrator">Administrator</option>
              <option value="Operator">Operator</option>
              <option value="Analyst">Analyst</option>
              <option value="Viewer">Viewer</option>
            </select>
          </div>
          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={createMutation.isPending}>
              {createMutation.isPending ? "Membuat..." : "Tambah User"}
            </Button>
          </div>
        </form>

        {createMutation.error ? (
          <ErrorAlert title="Gagal membuat user" message={createMutation.error.message} />
        ) : null}
        {deleteMutation.error ? (
          <ErrorAlert title="Gagal menghapus user" message={deleteMutation.error.message} />
        ) : null}
        {usersQuery.isLoading ? <LoadingState /> : null}
        {usersQuery.error ? (
          <ErrorAlert
            title="Gagal memuat user"
            message={usersQuery.error.message}
            onRetry={() => usersQuery.refetch()}
          />
        ) : null}
        <div className="space-y-2">
          {usersQuery.data?.map((user) => (
            <div
              key={user.id}
              className="flex flex-col gap-2 rounded-md border border-border p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="font-semibold text-foreground">{user.name}</p>
                <p className="text-muted-foreground">{user.email}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="outline">{user.role.name}</Badge>
                <Badge variant={user.active ? "success" : "warning"}>
                  {user.active ? "active" : "disabled"}
                </Badge>
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  title={
                    user.id === currentUserId
                      ? "Akun yang sedang digunakan tidak dapat dihapus"
                      : `Hapus ${user.name}`
                  }
                  disabled={user.id === currentUserId || deleteMutation.isPending}
                  onClick={() => {
                    deleteMutation.reset();
                    setDeleteTarget({ id: user.id, name: user.name, email: user.email });
                  }}
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
      <AlertDialog
        open={Boolean(deleteTarget)}
        title="Hapus user dari workspace?"
        description={
          deleteTarget
            ? `${deleteTarget.name} (${deleteTarget.email}) akan dikeluarkan dan seluruh sesi aktifnya pada workspace ini dicabut.`
            : ""
        }
        confirmLabel="Hapus User"
        tone="destructive"
        loading={deleteMutation.isPending}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setDeleteTarget(null);
        }}
        onConfirm={() => {
          if (!deleteTarget) return;
          deleteMutation.mutate(deleteTarget.id, {
            onSuccess: () => setDeleteTarget(null),
          });
        }}
      />
    </Card>
  );
}
