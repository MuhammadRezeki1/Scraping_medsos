import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { RoleVisibilityGuard } from "../../../features/auth/components/RoleVisibilityGuard";
import { RoleReportView } from "../../../features/report/components/RoleReportView";

export default function ReportsPage() {
  return (
    <RoleVisibilityGuard blockedRoles={["Administrator", "Analyst"]}>
      <PermissionGuard module="reports">
        <PageHeader
          title="Executive Report"
          description="Hasil final analisis Schedule Report dan Search Issue, lengkap dengan PDF dan ringkasan WhatsApp."
        />
        <RoleReportView />
      </PermissionGuard>
    </RoleVisibilityGuard>
  );
}
