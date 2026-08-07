"use client";

import { useEffect, useRef } from "react";
import { useAuth } from "../hooks/useAuth";
import { useAuthStore } from "../stores/auth.store";
import { useRouter, usePathname } from "next/navigation";
import { LoadingState } from "../../../components/common/LoadingState";
import { useWorkspaceStore } from "../../../stores/workspace.store";

const PRIMARY_WORKSPACE_ID = "primary-intel";

interface AuthGuardProps {
  children: React.ReactNode;
  requiredPermission?: string;
}

export function AuthGuard({ children, requiredPermission }: AuthGuardProps) {
  const {
    isAuthenticated,
    session,
    user,
    hasPermission,
    refreshWorkspaceContext,
  } = useAuth();
  const hasHydrated = useAuthStore((state) => state.hasHydrated);
  const { initializeForUser, resetWorkspace } = useWorkspaceStore();
  const router = useRouter();
  const pathname = usePathname();
  const synchronizedContextRef = useRef<string | null>(null);

  useEffect(() => {
    if (!hasHydrated) return;

    if (!isAuthenticated) {
      resetWorkspace();
      router.push(`/login?redirect=${encodeURIComponent(pathname)}`);
      return;
    }

    initializeForUser(user);

    if (requiredPermission && !hasPermission(requiredPermission)) {
      router.push("/dashboard");
    }
  }, [
    hasPermission,
    hasHydrated,
    initializeForUser,
    isAuthenticated,
    pathname,
    requiredPermission,
    resetWorkspace,
    router,
    user,
  ]);

  useEffect(() => {
    if (!hasHydrated || !isAuthenticated || !session || !user) return;
    const synchronizationKey = `${session.token}:${PRIMARY_WORKSPACE_ID}`;
    if (synchronizedContextRef.current === synchronizationKey) return;
    synchronizedContextRef.current = synchronizationKey;
    void refreshWorkspaceContext(PRIMARY_WORKSPACE_ID).catch(() => {
      synchronizedContextRef.current = null;
    });
  }, [
    hasHydrated,
    isAuthenticated,
    refreshWorkspaceContext,
    session,
    user,
  ]);

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-background">
        <LoadingState />
      </div>
    );
  }

  if (!hasHydrated) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-background">
        <LoadingState />
      </div>
    );
  }

  if (requiredPermission && !hasPermission(requiredPermission)) {
    return null;
  }

  return <>{children}</>;
}
