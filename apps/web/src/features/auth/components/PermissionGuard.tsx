"use client";

import { ReactNode } from "react";
import { usePermission } from "../hooks/usePermission";
import { ModuleName } from "../services/permission.service";
import { Alert, AlertDescription, AlertTitle } from "../../../components/ui/alert";
import { ShieldAlert } from "lucide-react";
import { Button } from "../../../components/ui/button";
import Link from "next/link";

interface PermissionGuardProps {
  module: ModuleName;
  action?: string;
  children: ReactNode;
  fallback?: ReactNode;
}

export function PermissionGuard({
  module,
  action,
  children,
  fallback,
}: PermissionGuardProps) {
  const { canAccessModule, can, role } = usePermission();

  const hasModuleAccess = canAccessModule(module);
  const hasActionAccess = action ? can(action) : true;

  if (hasModuleAccess && hasActionAccess) {
    return <>{children}</>;
  }

  if (fallback) {
    return <>{fallback}</>;
  }

  return (
    <div className="p-8 max-w-xl mx-auto my-12 space-y-4">
      <Alert variant="destructive" className="border-destructive/40 bg-destructive/5">
        <ShieldAlert className="h-5 w-5" />
        <AlertTitle className="font-bold text-sm">Akses Ditolak (Permission Denied)</AlertTitle>
        <AlertDescription className="text-xs leading-relaxed mt-1">
          Role Anda (<span className="font-semibold">{role || "Sesi Publik"}</span>) tidak memiliki izin untuk mengakses modul atau tindakan ini (<code className="font-mono">{module}</code> {action ? `:: ${action}` : ""}).
        </AlertDescription>
      </Alert>
      <div className="flex justify-center">
        <Link href="/dashboard">
          <Button variant="outline" size="sm">
            Kembali ke Dashboard Persona
          </Button>
        </Link>
      </div>
    </div>
  );
}
