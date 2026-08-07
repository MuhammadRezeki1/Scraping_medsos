"use client";

import { useParams, notFound } from "next/navigation";
import { PageHeader } from "../../../../components/common/PageHeader";
import { PermissionGuard } from "../../../../features/auth/components/PermissionGuard";
import { DatasetCenterView } from "../../../../features/dataset/components/DatasetCenterView";
import type { DatasetPlatform } from "../../../../features/dataset/types/dataset.types";

const PLATFORM_LABELS: Record<DatasetPlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  twitter: "X / Twitter",
  news: "News",
};

export default function PlatformCollectionPage() {
  const params = useParams<{ platform: string }>();
  const platform = params.platform as DatasetPlatform;
  if (!(platform in PLATFORM_LABELS)) notFound();

  return (
    <PermissionGuard module="dataset-center">
      <PageHeader
        title={`Koleksi ${PLATFORM_LABELS[platform]}`}
        description={`Seluruh hasil ${PLATFORM_LABELS[platform]} yang sudah dideduplikasi dan tersimpan di Dataset Center.`}
      />
      <DatasetCenterView lockedPlatform={platform} />
    </PermissionGuard>
  );
}
