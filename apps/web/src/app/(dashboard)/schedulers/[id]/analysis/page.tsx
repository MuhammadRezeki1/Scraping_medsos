"use client";

import { useParams, useSearchParams } from "next/navigation";
import { ErrorAlert } from "../../../../../components/common/ErrorAlert";
import { SchedulerAnalysisPageView } from "../../../../../features/scheduler/components/SchedulerAnalysisPageView";

export default function SchedulerAnalysisPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const executionId = searchParams.get("execution") ?? "";
  if (!executionId) {
    return (
      <ErrorAlert
        title="Eksekusi belum dipilih"
        message="Buka analisis dari salah satu hasil Pantau Issue Harian."
      />
    );
  }
  return <SchedulerAnalysisPageView schedulerId={params.id} executionId={executionId} />;
}
