"use client";

import { Bell, Building, Key, Palette, Settings, Shield, User } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { useAuth } from "../../auth/hooks/useAuth";
import { usePermission } from "../../auth/hooks/usePermission";
import { useSettings } from "../hooks/useSettings";
import { UserManagementPanel } from "./UserManagementPanel";

export function RoleSettingsView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const { user } = useAuth();
  const { can, getAccessLevel } = usePermission();
  const settingsQuery = useSettings(activeWorkspaceId);
  const accessLevel = getAccessLevel("settings");
  const canReadOnlyProfile = can("profile.view") || can("settings.personal");
  const [showUsers, setShowUsers] = useState(false);

  if (!activeWorkspaceId || settingsQuery.isLoading) {
    return <LoadingState />;
  }

  if (settingsQuery.isError && !canReadOnlyProfile) {
    return (
      <ErrorAlert
        title="Settings API belum tersedia"
        message={settingsQuery.error.message}
        onRetry={() => settingsQuery.refetch()}
      />
    );
  }

  const overview = settingsQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Settings className="h-6 w-6 text-primary" />
          <div>
            <h2 className="text-sm font-bold text-foreground">Settings Scope</h2>
            <p className="text-xs text-muted-foreground">Access level: {accessLevel}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can("settings.full") && <Badge variant="info">Full settings</Badge>}
          {can("engine.integration.manage") && (
            <Badge variant="secondary">Engine integration</Badge>
          )}
          {can("settings.personal") && <Badge variant="outline">Personal</Badge>}
          {can("profile.view") && <Badge variant="outline">Profile only</Badge>}
        </div>
      </div>

      {settingsQuery.isError && canReadOnlyProfile && (
        <ErrorAlert
          title="Settings API belum tersedia"
          message={settingsQuery.error.message}
          onRetry={() => settingsQuery.refetch()}
        />
      )}

      {overview ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <Building className="h-4 w-4 text-primary" />
                Organization
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div>
                <span className="text-muted-foreground">Name</span>
                <p className="font-semibold text-foreground">{overview.organizationName}</p>
              </div>
              <div>
                <span className="text-muted-foreground">Plan</span>
                <p className="font-semibold text-foreground">{overview.plan}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">{overview.userCount} users</Badge>
                <Badge variant="outline">{overview.apiIntegrations} integrations</Badge>
                <Badge variant={overview.auditEnabled ? "success" : "warning"}>
                  Audit {overview.auditEnabled ? "enabled" : "disabled"}
                </Badge>
              </div>
            </CardContent>
          </Card>

          {can("system.manage") && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm font-bold">
                  <Key className="h-4 w-4 text-primary" />
                  Security & API
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <p className="text-muted-foreground">
                  Konfigurasi token, integrasi API, audit, dan kontrol sistem.
                </p>
                <p className="font-medium text-foreground">
                  Konfigurasi sensitif dikelola oleh backend dan tidak pernah ditampilkan.
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      ) : (
        <EmptyState
          icon={<Settings className="h-10 w-10 text-muted-foreground" />}
          title="Settings organisasi belum tersedia"
          description="Backend settings belum mengembalikan konfigurasi organisasi untuk workspace ini."
        />
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {can("user.manage") && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <User className="h-4 w-4 text-primary" />
                Users & Roles
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Button
                size="sm"
                variant="outline"
                className="w-full text-xs"
                onClick={() => setShowUsers((visible) => !visible)}
              >
                {showUsers ? "Tutup User Management" : "Buka User Management"}
              </Button>
            </CardContent>
          </Card>
        )}

        {can("settings.personal") && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <Bell className="h-4 w-4 text-primary" />
                Preferences
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p>Notifikasi, tema, dan preferensi tampilan akun.</p>
              <Button size="sm" variant="outline" className="w-full text-xs">
                Atur Preferensi
              </Button>
            </CardContent>
          </Card>
        )}

        {canReadOnlyProfile && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <Shield className="h-4 w-4 text-primary" />
                Profile
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <p className="font-semibold text-foreground">{user?.name}</p>
              <p className="text-muted-foreground">{user?.email}</p>
              <p className="text-muted-foreground">Role: {user?.role}</p>
            </CardContent>
          </Card>
        )}

        {can("settings.personal") && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm font-bold">
                <Palette className="h-4 w-4 text-primary" />
                Display
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              Preferensi tampilan mengikuti theme global aplikasi.
            </CardContent>
          </Card>
        )}
      </div>

      {showUsers && can("user.manage") ? (
        <UserManagementPanel
          workspaceId={activeWorkspaceId}
          currentUserId={user?.id ?? null}
          onClose={() => setShowUsers(false)}
        />
      ) : null}
    </div>
  );
}
