"use client";

import { useParams } from "next/navigation";
import { SchedulerDetailPageView } from "../../../../features/scheduler/components/SchedulerDetailPageView";

export default function SchedulerDetailPage() {
  const params = useParams<{ id: string }>();
  return <SchedulerDetailPageView schedulerId={params.id} />;
}
