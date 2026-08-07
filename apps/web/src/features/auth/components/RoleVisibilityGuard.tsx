"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { UserRole } from "../types/auth.types";
import { usePermission } from "../hooks/usePermission";

export function RoleVisibilityGuard({
  blockedRoles,
  children,
}: {
  blockedRoles: UserRole[];
  children: ReactNode;
}) {
  const { role } = usePermission();
  const router = useRouter();
  const blocked = Boolean(role && blockedRoles.includes(role));

  useEffect(() => {
    if (blocked) router.replace("/dashboard");
  }, [blocked, router]);

  if (!role || blocked) return null;
  return <>{children}</>;
}
