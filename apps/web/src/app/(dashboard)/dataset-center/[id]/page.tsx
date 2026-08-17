"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bookmark,
  ExternalLink,
  Heart,
  MessageCircle,
  Share2,
  Eye,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { AlertDialog } from "../../../../components/ui/alert-dialog";
import { Button } from "../../../../components/ui/button";
import { PostIntelligenceTabs } from "../../../../components/intelligence/PostIntelligenceTabs";
import { PostThumbnail } from "../../../../components/intelligence/PostThumbnail";
import { PermissionGuard } from "../../../../features/auth/components/PermissionGuard";
import { PostAnalysisWorkflow } from "../../../../features/dataset/components/PostAnalysisWorkflow";
import { datasetService } from "../../../../features/dataset/services/dataset.service";
import { formatViewMetric, viewMetricTitle } from "../../../../features/dataset/utils/engagement";
import { useWorkspaceStore } from "../../../../stores/workspace.store";

export default function DatasetPostDetailPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const issueId = searchParams.get("issueId");
  const source = searchParams.get("source");
  const fromIpoleksosbudhankam = source === "ipoleksosbudhankam";
  const router = useRouter();
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const post = useQuery({
    queryKey: ["dataset", workspaceId, "post", params.id],
    queryFn: () => datasetService.post(params.id),
    enabled: Boolean(workspaceId && params.id),
  });
  const permanent = useMutation({
    mutationFn: (value: boolean) => datasetService.setPermanent(params.id, value),
    onSuccess: () =>
      void queryClient.invalidateQueries({
        queryKey: ["dataset", workspaceId, "post", params.id],
      }),
  });
  const deletePost = useMutation({
    mutationFn: () => datasetService.removePost(params.id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard", workspaceId] }),
      ]);
      router.push(backHref({ issueId, fromIpoleksosbudhankam }));
    },
  });
  const item = post.data;
  const backUrl = backHref({ issueId, fromIpoleksosbudhankam });
  return (
    <PermissionGuard
      module={
        issueId
          ? "issue-monitoring"
          : fromIpoleksosbudhankam
            ? "ipoleksosbudhankam"
            : "dataset-center"
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex items-center gap-3">
            <Link
              href={backUrl}
              className="flex h-9 w-9 items-center justify-center rounded-md border border-input hover:bg-accent"
              title="Kembali"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <h1 className="text-xl font-bold">Dataset Post Detail</h1>
              <p className="text-xs text-muted-foreground">{item?.externalId ?? params.id}</p>
            </div>
          </div>
          {item && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => permanent.mutate(!item.permanent)}
                disabled={permanent.isPending}
              >
                <Bookmark className="mr-2 h-4 w-4" />
                {item.permanent ? "Batalkan permanen" : "Simpan permanen"}
              </Button>
              <Button
                variant="destructive"
                onClick={() => setDeleteDialogOpen(true)}
                disabled={deletePost.isPending}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Hapus permanen
              </Button>
              {item.sourceUrl && (
                <a
                  href={item.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
                >
                  <ExternalLink className="mr-2 h-4 w-4" />
                  Sumber
                </a>
              )}
            </div>
          )}
        </div>

        {!item ? (
          <div className="py-20 text-center text-sm text-muted-foreground">Memuat detail...</div>
        ) : (
          <>
            <PostIntelligenceTabs
              post={{
                id: item.id,
                platform: item.platform,
                author: item.authorDisplayName || item.authorUsername || "Media Indonesia",
                caption: item.text,
                url: item.sourceUrl,
                postedAt: item.postedAt,
                topic: item.masterTopic?.name ?? null,
                keywords: item.keyword?.keyword ? [item.keyword.keyword] : [],
                engagement: {
                  likes: item.likeCount,
                  comments: item.commentCount,
                  views: item.viewCount,
                  shares: item.shareCount,
                },
              }}
            >
              <div className="space-y-5">
                <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                  <div className="space-y-4">
                    <div className="max-h-[520px] overflow-hidden rounded-md border border-border">
                      <PostThumbnail
                        platform={item.platform}
                        thumbnailUrl={item.thumbnailUrl}
                        sourceUrl={item.sourceUrl}
                        alt={`Thumbnail ${item.authorDisplayName || item.authorUsername || item.platform}`}
                        fallbackText={item.text}
                      />
                    </div>
                    <div className="rounded-md border border-border bg-card p-5">
                      <div className="mb-4 flex items-center gap-3">
                        <div
                          className="h-11 w-11 rounded-full bg-muted bg-cover bg-center"
                          style={
                            item.authorAvatarUrl
                              ? {
                                  backgroundImage: `url("${item.authorAvatarUrl.replace(/"/g, "%22")}")`,
                                }
                              : undefined
                          }
                        />
                        <div>
                          <p className="font-semibold">
                            {item.authorDisplayName || item.authorUsername || "Media Indonesia"}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {item.authorUsername
                              ? `@${item.authorUsername.replace(/^@/, "")}`
                              : item.platform}
                          </p>
                        </div>
                      </div>
                      <p className="whitespace-pre-wrap text-sm leading-6">{item.text}</p>
                    </div>
                  </div>
                  <aside className="space-y-4">
                    <div className="rounded-md border border-border bg-card p-4">
                      <h2 className="mb-3 text-sm font-semibold">Engagement terbaru</h2>
                      <div className="grid grid-cols-2 gap-3">
                        <Metric
                          icon={Eye}
                          label="Views"
                          value={item.viewCount}
                          unavailableWhenZero
                        />
                        <Metric icon={Heart} label="Likes" value={item.likeCount} />
                        <Metric icon={MessageCircle} label="Comments" value={item.commentCount} />
                        <Metric icon={Share2} label="Shares" value={item.shareCount} />
                      </div>
                    </div>
                    <div className="rounded-md border border-border bg-card p-4 text-xs">
                      <h2 className="mb-3 text-sm font-semibold">Klasifikasi</h2>
                      <dl className="grid grid-cols-[100px_1fr] gap-y-2">
                        <dt className="text-muted-foreground">Platform</dt>
                        <dd>{item.platform}</dd>
                        <dt className="text-muted-foreground">Waktu posting</dt>
                        <dd>{formatPublishedAt(item.postedAt)}</dd>
                        <dt className="text-muted-foreground">Master topic</dt>
                        <dd>{item.masterTopic?.name ?? "-"}</dd>
                        <dt className="text-muted-foreground">Keyword</dt>
                        <dd>{item.keyword?.keyword ?? "-"}</dd>
                        <dt className="text-muted-foreground">Official</dt>
                        <dd>{item.official ? "Ya" : "Tidak"}</dd>
                        <dt className="text-muted-foreground">Snapshot</dt>
                        <dd>{item.snapshots?.length ?? 0}</dd>
                      </dl>
                    </div>
                  </aside>
                </section>

                <section className="rounded-md border border-border bg-card p-5">
                  <h2 className="mb-4 text-sm font-semibold">Snapshot Engagement</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border text-muted-foreground">
                        <tr>
                          <th className="py-2">Waktu</th>
                          <th>Views</th>
                          <th>Likes</th>
                          <th>Comments</th>
                          <th>Shares</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(item.snapshots ?? []).map((snapshot) => (
                          <tr key={snapshot.id} className="border-b border-border last:border-0">
                            <td className="py-2">
                              {new Date(snapshot.capturedAt).toLocaleString("id-ID")}
                            </td>
                            <td title={viewMetricTitle(snapshot.viewCount)}>
                              {formatViewMetric(snapshot.viewCount)}
                            </td>
                            <td>{snapshot.likeCount.toLocaleString("id-ID")}</td>
                            <td>{snapshot.commentCount.toLocaleString("id-ID")}</td>
                            <td>{snapshot.shareCount.toLocaleString("id-ID")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section id="analisis-posting" className="scroll-mt-24">
                  <PostAnalysisWorkflow post={item} />
                </section>
              </div>
            </PostIntelligenceTabs>
            <AlertDialog
              open={deleteDialogOpen}
              tone="destructive"
              title="Hapus posting dari dataset?"
              description={`Posting ${item.authorDisplayName || item.authorUsername || item.platform} ini akan dihapus dari tampilan Dataset Center, Search Issue, Topik Isu, dan dashboard. Snapshot serta komentar tetap tersimpan untuk audit internal.`}
              confirmLabel="Ya, hapus"
              cancelLabel="Batal"
              loading={deletePost.isPending}
              onConfirm={() => deletePost.mutate()}
              onOpenChange={setDeleteDialogOpen}
            />
          </>
        )}
      </div>
    </PermissionGuard>
  );
}

function backHref({
  issueId,
  fromIpoleksosbudhankam,
}: {
  issueId: string | null;
  fromIpoleksosbudhankam: boolean;
}) {
  if (issueId) return `/issue-monitoring/${encodeURIComponent(issueId)}`;
  if (fromIpoleksosbudhankam) return "/ipoleksosbudhankam";
  return "/dataset-center";
}

function Metric({
  icon: Icon,
  label,
  value,
  unavailableWhenZero = false,
}: {
  icon: typeof Eye;
  label: string;
  value: number;
  unavailableWhenZero?: boolean;
}) {
  const unavailable = unavailableWhenZero && value <= 0;
  return (
    <div
      className="rounded-md bg-muted/50 p-3"
      title={unavailable ? viewMetricTitle(value) : undefined}
    >
      <Icon className="mb-2 h-4 w-4 text-primary" />
      <p className="font-mono text-lg font-bold">
        {unavailable ? "Tidak tersedia" : value.toLocaleString("id-ID")}
      </p>
      <p className="text-[10px] text-muted-foreground">{label}</p>
    </div>
  );
}

function formatPublishedAt(value: string | null) {
  if (!value) return "Tidak tersedia dari sumber";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Tidak tersedia dari sumber";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "long",
    timeStyle: "medium",
    timeZone: "Asia/Jakarta",
  }).format(date);
}
