"use client";

import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { SystemWorkloadView } from "../../../features/system-workload/SystemWorkloadView";

export default function SystemWorkloadPage() {
  return (
    <PermissionGuard module="system-workload" action="system.manage">
      <div className="space-y-6">
        <PageHeader
          title="System & Workload Monitor"
          description="Telemetri infrastruktur, aplikasi, job, queue, worker, dan scheduler—khusus System Administrator."
        />
        <SystemWorkloadView />
      </div>
    </PermissionGuard>
  );
}
