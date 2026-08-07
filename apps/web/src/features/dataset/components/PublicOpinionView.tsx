"use client";

import { useQuery } from "@tanstack/react-query";
import { Clock3, ExternalLink, Heart, MessageCircle, Search } from "lucide-react";
import { useState } from "react";
import { Input } from "../../../components/ui/input";
import { Pagination } from "../../../components/ui/pagination";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { datasetService } from "../services/dataset.service";
import type { DatasetPlatform } from "../types/dataset.types";

const PLATFORMS: Array<{ value: DatasetPlatform | ""; label: string }> = [
  { value: "", label: "Semua" },
  { value: "instagram", label: "Instagram" },
  { value: "tiktok", label: "TikTok" },
  { value: "twitter", label: "X / Twitter" },
  { value: "news", label: "News" },
];

export function PublicOpinionView({ timeline = false }: { timeline?: boolean }) {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const [platform, setPlatform] = useState<DatasetPlatform | "">("");
  const [range, setRange] = useState<"all" | "7d" | "14d" | "30d">("7d");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const comments = useQuery({
    queryKey: ["dataset", workspaceId, "comments", platform, range, search, page],
    queryFn: () =>
      datasetService.comments({
        ...(platform ? { platform } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
        range,
        page,
        limit: 18,
      }),
    enabled: Boolean(workspaceId),
    placeholderData: (previous) => previous,
    refetchInterval: 15_000,
  });
  const totalPages = comments.data
    ? Math.max(1, Math.ceil(comments.data.total / comments.data.limit))
    : 1;

  return (
    <div className="space-y-5">
      <div className="space-y-3 border-y border-border py-4">
        <div className="flex flex-wrap gap-2">
          {PLATFORMS.map((item) => (
            <button
              key={item.value || "all"}
              onClick={() => {
                setPlatform(item.value);
                setPage(1);
              }}
              className={`rounded-md border px-3 py-2 text-xs font-semibold ${
                platform === item.value
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-muted-foreground"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-3">
          <div className="flex rounded-md border border-border p-1">
            {(["7d", "14d", "30d", "all"] as const).map((value) => (
              <button
                key={value}
                onClick={() => {
                  setRange(value);
                  setPage(1);
                }}
                className={`rounded px-3 py-1.5 text-xs font-semibold ${
                  range === value ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                }`}
              >
                {value === "all" ? "Semua" : value.replace("d", " hari")}
              </button>
            ))}
          </div>
          <label className="relative min-w-64 flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="Cari komentar, akun, atau isi posting"
              className="pl-9"
            />
          </label>
        </div>
      </div>

      <div>
        <h2 className="text-base font-semibold">
          {timeline ? "Timeline Sentimen" : "Public Opinion"}
        </h2>
        <p className="text-xs text-muted-foreground">
          {(comments.data?.total ?? 0).toLocaleString("id-ID")} komentar lintas platform
        </p>
      </div>

      {comments.isLoading ? (
        <div className="py-16 text-center text-sm text-muted-foreground">Memuat komentar...</div>
      ) : comments.data?.items.length ? (
        <div className={timeline ? "ml-3 space-y-0 border-l border-dashed border-primary/50" : "grid gap-3 md:grid-cols-2 xl:grid-cols-3"}>
          {comments.data.items.map((comment) => (
            <article
              key={comment.id}
              className={timeline ? "relative ml-6 border-b border-border py-4" : "rounded-md border border-border bg-card p-4"}
            >
              {timeline && <span className="absolute -left-[29px] top-6 h-2.5 w-2.5 rounded-full bg-primary" />}
              <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold">
                    {comment.authorDisplayName || comment.authorUsername || "Pengguna media sosial"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {comment.post?.platform === "twitter" ? "X / Twitter" : comment.post?.platform}
                  </p>
                </div>
                {comment.sentiment && (
                  <span className="rounded-full border border-border px-2 py-1 text-[10px] font-semibold uppercase">
                    {comment.sentiment}
                  </span>
                )}
              </div>
              <p className="text-sm leading-5">{comment.text}</p>
              {comment.post?.text && (
                <p className="mt-3 line-clamp-2 border-l-2 border-primary/40 pl-3 text-xs text-muted-foreground">
                  {comment.post.text}
                </p>
              )}
              <div className="mt-3 flex items-center gap-4 border-t border-border pt-3 text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" />{formatDate(comment.postedAt)}</span>
                <span className="flex items-center gap-1"><Heart className="h-3.5 w-3.5" />{comment.likeCount}</span>
                <span className="flex items-center gap-1"><MessageCircle className="h-3.5 w-3.5" />{comment.replyCount ?? 0}</span>
                {comment.post?.sourceUrl && (
                  <a href={comment.post.sourceUrl} target="_blank" rel="noreferrer" className="ml-auto text-primary" title="Buka posting sumber">
                    <ExternalLink className="h-4 w-4" />
                  </a>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="border border-dashed border-border py-16 text-center text-sm text-muted-foreground">
          Belum ada komentar untuk kombinasi filter ini.
        </div>
      )}

      {comments.data && comments.data.total > comments.data.limit && (
        <Pagination
          page={page}
          totalPages={totalPages}
          totalItems={comments.data.total}
          itemLabel="komentar"
          disabled={comments.isFetching}
          onPageChange={setPage}
          label="Pagination komentar"
        />
      )}
    </div>
  );
}

function formatDate(value?: string | null) {
  if (!value) return "Waktu tidak tersedia";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}
