"use client";

import { PageHeader } from "../../../components/common/PageHeader";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { AdaptiveReliabilityView } from "../../../features/adaptive-reliability/AdaptiveReliabilityView";

export default function AdaptiveReliabilityPage() {
  return (
    <PermissionGuard module="adaptive-reliability">
      <PageHeader
        title="Adaptive Scraping & Reliability"
        description="Adaptive Planner, Platform Health, Worker Status, Retry Timeline, Failure Analysis, Dataset Validation, dan Mission Timeline."
      />
      <AdaptiveReliabilityView />
    </PermissionGuard>
  );
}
