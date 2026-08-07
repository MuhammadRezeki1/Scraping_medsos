"use client";

import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { DatasetCenterView } from "../../../features/dataset/components/DatasetCenterView";

export default function DatasetCenterPage() {
  return (
    <PermissionGuard module="dataset-center">
      <PageHeader
        title="Intelligence Dataset Center"
        description="Dataset PostgreSQL dari collector otomatis Instagram, TikTok, X, dan News."
      />
      <DatasetCenterView />
    </PermissionGuard>
  );
}
