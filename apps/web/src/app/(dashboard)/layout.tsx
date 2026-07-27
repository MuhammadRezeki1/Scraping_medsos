"use client";

import React from "react";
import { AppShell } from "../../components/layout/AppShell";
import { AuthGuard } from "../../features/auth/components/AuthGuard";

export default function DashboardGroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AuthGuard>
      <AppShell>{children}</AppShell>
    </AuthGuard>
  );
}
