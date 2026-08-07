"use client";

import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { AiRoutingView } from "../../../features/settings/components/AiRoutingView";

export default function AiRoutingPage() {
  return (
    <PermissionGuard module="ai-routing" action="system.manage">
      <div className="space-y-6">
        <PageHeader
          title="AI Routing & Combo"
          description="Kelola API key, combo, dan koneksi 9Router khusus Super Admin."
        />
        <AiRoutingView />
      </div>
    </PermissionGuard>
  );
}
