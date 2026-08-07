"use client";

import { getEngineActor, type EngineJobResult } from "@sios/engine-contracts";
import { ExternalLink, FileJson, MessageCircle } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Pagination } from "../../../components/ui/pagination";
import { SocialTopPostsPanel } from "./SocialTopPostsPanel";

type JsonRecord = Record<string, unknown>;

const PROFILE_FIELDS = [
  ["followers", "Followers"],
  ["follower_count", "Followers"],
  ["followers_count", "Followers"],
  ["followerCount", "Followers"],
  ["followersCount", "Followers"],
  ["following", "Following"],
  ["following_count", "Following"],
  ["followingCount", "Following"],
  ["friendsCount", "Following"],
  ["total_likes", "Total likes"],
  ["heart_count", "Total likes"],
  ["like_count", "Likes"],
  ["likes", "Likes"],
  ["total_videos", "Posts"],
  ["video_count", "Posts"],
  ["posts_count", "Posts"],
] as const;

const CONTENT_FIELDS = [
  ["play_count", "Views"],
  ["view_count", "Views"],
  ["views", "Views"],
  ["digg_count", "Likes"],
  ["like_count", "Likes"],
  ["likes_count", "Likes"],
  ["likes", "Likes"],
  ["likeCount", "Likes"],
  ["comment_count", "Comments"],
  ["comments_count", "Comments"],
  ["commentCount", "Comments"],
  ["reply_count", "Replies"],
  ["replyCount", "Replies"],
  ["share_count", "Shares"],
  ["collect_count", "Saves"],
  ["retweet_count", "Reposts"],
  ["retweetCount", "Reposts"],
  ["quoteCount", "Quotes"],
] as const;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isContentRecord(value: unknown, depth = 0): value is JsonRecord {
  if (!isRecord(value) || depth > 3) return false;
  if (
    [
      "post_id",
      "tweet_id",
      "video_id",
      "comment_id",
      "shortcode",
      "url",
      "permalink",
      "caption",
      "description",
      "text",
      "full_text",
      "rawContent",
      "title",
    ].some((key) => value[key] !== undefined && value[key] !== null && value[key] !== "")
  ) {
    return true;
  }
  return ["raw", "post", "video", "tweet", "content"].some((key) =>
    isContentRecord(value[key], depth + 1),
  );
}

function first(record: JsonRecord, names: readonly string[]) {
  for (const name of names) {
    const value = record[name];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function text(record: JsonRecord, names: readonly string[]) {
  const value = first(record, names);
  return typeof value === "string" ? value : undefined;
}

function image(record: JsonRecord, depth = 0): string | undefined {
  if (depth > 4) return undefined;
  const value = text(record, [
    "avatar_url",
    "avatar",
    "avatarUrl",
    "author_avatar",
    "authorAvatar",
    "profile_picture",
    "profile_pic",
    "profile_pic_url_hd",
    "profile_pic_url",
    "profile_image_url",
    "profileImageUrl",
    "thumbnail",
    "thumbnail_url",
    "thumbnailUrl",
    "video_thumbnail",
    "displayImage",
    "cover",
    "cover_url",
    "display_url",
    "image_url",
    "imageUrl",
    "media_url",
    "media_url_https",
    "preview_image_url",
    "photo_url",
    "fullUrl",
    "previewImageUrl",
  ]);
  if (value?.startsWith("http://") || value?.startsWith("https://")) {
    return value;
  }
  for (const key of [
    "owner",
    "user",
    "author",
    "profile",
    "media",
    "mediaDetails",
    "extendedEntities",
    "image",
    "images",
    "photos",
    "videos",
    "animated",
    "image_versions2",
    "candidates",
  ]) {
    const nested = record[key];
    if (Array.isArray(nested)) {
      for (const item of nested) {
        if (
          typeof item === "string" &&
          (item.startsWith("http://") || item.startsWith("https://"))
        ) {
          return item;
        }
        if (isRecord(item)) {
          const found = image(item, depth + 1);
          if (found) return found;
        }
      }
    } else if (isRecord(nested)) {
      const found = image(nested, depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

function link(record: JsonRecord) {
  const value = text(record, [
    "url",
    "post_url",
    "video_url",
    "tweet_url",
    "permalink",
    "webVideoUrl",
    "source_url",
  ]);
  return value?.startsWith("http://") || value?.startsWith("https://") ? value : undefined;
}

function count(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? new Intl.NumberFormat("id-ID", { notation: "compact" }).format(value)
    : typeof value === "string" && value.trim()
      ? value
      : undefined;
}

function metrics(record: JsonRecord, definitions: readonly (readonly [string, string])[]) {
  const seen = new Set<string>();
  const values: { label: string; value: string }[] = [];
  for (const [field, label] of definitions) {
    if (seen.has(label)) continue;
    const value = count(record[field]);
    if (value !== undefined) {
      seen.add(label);
      values.push({ label, value });
    }
  }
  return values;
}

function unwrap(value: unknown): unknown {
  let current = value;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!isRecord(current)) break;
    const keys = Object.keys(current);
    if (
      isRecord(current.data) &&
      keys.every((key) => ["success", "message", "timestamp", "data", "_saved_file"].includes(key))
    ) {
      current = current.data;
      continue;
    }
    if (
      current.result !== undefined &&
      keys.every((key) => ["result", "status", "job_id", "jobId", "actor", "records"].includes(key))
    ) {
      current = current.result;
      continue;
    }
    if (
      current.result !== undefined &&
      keys.every((key) =>
        [
          "platform",
          "jobId",
          "status",
          "records",
          "result",
          "retrievedAt",
          "actor",
          "errorMessage",
        ].includes(key),
      )
    ) {
      current = current.result;
      continue;
    }
    break;
  }
  return current;
}

function findItems(value: unknown, depth = 0): JsonRecord[] {
  if (depth > 8) return [];
  if (Array.isArray(value)) {
    const nested = value.flatMap((item) => findItems(item, depth + 1));
    if (nested.length > 0) return nested;
    return value.filter(isContentRecord).map(contentRecord);
  }
  if (!isRecord(value)) return [];
  for (const key of [
    "posts",
    "videos",
    "tweets",
    "items",
    "item",
    "results",
    "result",
    "comments",
    "users",
    "data",
  ]) {
    if (Array.isArray(value[key])) {
      const records = value[key].filter(isRecord).map(contentRecord);
      const nested = records.flatMap((item) => findItems(item, depth + 1));
      return nested.length > 0 ? nested : records;
    }
    if (isRecord(value[key])) {
      const nested = findItems(value[key], depth + 1);
      if (nested.length > 0) return nested;
    }
  }
  if (isRecord(value.raw)) return [contentRecord(value)];
  return [];
}

function contentRecord(value: JsonRecord): JsonRecord {
  let current: JsonRecord = value;
  for (const key of ["item", "post", "video", "tweet", "raw", "content", "data"]) {
    if (isRecord(value[key])) {
      current = { ...value, ...value[key] };
      break;
    }
  }
  const owner = isRecord(current.owner) ? current.owner : undefined;
  const user = isRecord(current.user) ? current.user : undefined;
  return {
    ...current,
    ...(owner
      ? {
          owner_username: owner.username,
          owner_full_name: owner.full_name ?? owner.name,
          owner_verified: owner.is_verified,
        }
      : {}),
    ...(user
      ? {
          username: current.username ?? user.username,
          display_name: current.display_name ?? user.displayname ?? user.name,
          profileImageUrl: current.profileImageUrl ?? user.profileImageUrl,
          follower_count: current.follower_count ?? user.followersCount,
        }
      : {}),
  };
}

function profileRecord(value: unknown, depth = 0): JsonRecord | undefined {
  if (depth > 6) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = profileRecord(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  if (
    first(value, ["username", "display_name", "full_name", "followers", "follower_count"]) !==
    undefined
  ) {
    return value;
  }
  if (isRecord(value.profile)) {
    return {
      ...value.profile,
      ...(isRecord(value.statistics) ? value.statistics : {}),
      ...(isRecord(value.engagement) ? value.engagement : {}),
    };
  }
  for (const key of ["result", "item", "data", "user", "account"]) {
    if (isRecord(value[key])) {
      const found = profileRecord(value[key], depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

function actorId(value: unknown, depth = 0): string | undefined {
  if (depth > 6) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = actorId(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  if (typeof value.actor === "string" && value.actor) return value.actor;
  for (const key of ["result", "item", "data"]) {
    const found = actorId(value[key], depth + 1);
    if (found) return found;
  }
  return undefined;
}

function resultState(value: unknown, depth = 0): JsonRecord | undefined {
  if (depth > 7 || !isRecord(value)) return undefined;
  if (value.match_status || value.matchStatus || value.error_type || value.errorType) return value;
  for (const key of ["result", "item", "data"]) {
    const found = resultState(value[key], depth + 1);
    if (found) return found;
  }
  return undefined;
}

function sourceHealth(value: unknown, depth = 0): JsonRecord[] {
  if (depth > 7 || !isRecord(value)) return [];
  const raw = value.source_health ?? value.sourceHealth;
  if (Array.isArray(raw)) return raw.filter(isRecord);
  for (const key of ["result", "item", "data"]) {
    const found = sourceHealth(value[key], depth + 1);
    if (found.length > 0) return found;
  }
  return [];
}

export function EngineResultView({
  result,
  compact = false,
  showTechnicalJson = true,
}: {
  result: EngineJobResult;
  compact?: boolean;
  showTechnicalJson?: boolean;
}) {
  const payload = unwrap(result.result);
  const resolvedActorId = result.actor ?? actorId(payload);
  const actor = resolvedActorId ? getEngineActor(result.platform, resolvedActorId) : undefined;
  const category = actor?.category;
  const profile =
    category === "profile" || resolvedActorId?.includes("profile")
      ? profileRecord(payload)
      : undefined;
  const items = findItems(payload);
  const state = resultState(payload);
  const matchStatus = text(state ?? {}, ["match_status", "matchStatus"]);
  const sourceHealthItems = sourceHealth(payload);

  return (
    <div className="space-y-5">
      {result.platform === "instagram" && sourceHealthItems.length > 0 ? (
        <InstagramSourceHealth items={sourceHealthItems} />
      ) : null}
      {profile ? <ProfileResult profile={profile} platform={result.platform} /> : null}
      {!profile &&
      (result.platform === "instagram" ||
        result.platform === "tiktok" ||
        result.platform === "twitter") &&
      (!resolvedActorId ||
        ["keyword_search", "hashtag_search", "search", "twitter_search_tweets"].includes(
          resolvedActorId,
        )) ? (
        <SocialTopPostsPanel results={[result]} />
      ) : null}
      {!profile && items.length > 0 ? (
        <ContentResults items={items} platform={result.platform} compact={compact} />
      ) : null}
      {!profile && items.length === 0 && isContentRecord(payload) ? (
        <SingleContentResult item={payload} platform={result.platform} />
      ) : null}
      {!profile && items.length === 0 && !isContentRecord(payload) ? (
        <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
          {matchStatus === "NO_MATCH"
            ? "NO_MATCH — feed berhasil diambil, tetapi tidak ada posting yang cocok dengan keyword dan rentang tanggal."
            : matchStatus === "SOURCE_ERROR"
              ? "SOURCE_ERROR — Instagram gagal mengambil data sumber. Periksa status endpoint dan cookie pada tabel health."
              : "No Relevant Content Found"}
        </p>
      ) : null}
      {showTechnicalJson ? (
        <details className="border-t border-border pt-4">
          <summary className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
            <FileJson className="h-4 w-4" />
            Technical JSON
          </summary>
          <pre className="mt-3 max-h-[32rem] overflow-auto rounded-md border border-border bg-background p-4 text-[11px] leading-5 text-foreground">
            {JSON.stringify(result.result, null, 2)}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

function InstagramSourceHealth({ items }: { items: JsonRecord[] }) {
  return (
    <section className="space-y-3 rounded-md border border-border p-4">
      <div>
        <h4 className="font-mono text-xs font-bold">Health Feed Instagram per Media</h4>
        <p className="mt-1 text-xs text-muted-foreground">
          Akses feed, jumlah posting terbaru, dan sinkronisasi terakhir.
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {items.map((item, index) => {
          const username = text(item, ["username"]) ?? `source-${index + 1}`;
          const accessible = item.feed_accessible === true || item.feedAccessible === true;
          const latestPosts = count(item.latest_posts ?? item.latestPosts);
          const synchronizedAt = text(item, ["synchronized_at", "synchronizedAt"]);
          return (
            <article
              key={`${username}-${index}`}
              className="rounded-md border border-border p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="font-mono">@{username}</strong>
                <Badge variant={accessible ? "success" : "destructive"}>
                  {accessible ? "Feed OK" : "SOURCE_ERROR"}
                </Badge>
              </div>
              <p className="mt-2 text-muted-foreground">Posting terbaru: {latestPosts}</p>
              <p className="mt-1 text-muted-foreground">
                Sinkron: {synchronizedAt ? new Date(synchronizedAt).toLocaleString("id-ID") : "-"}
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function ProfileResult({ profile, platform }: { profile: JsonRecord; platform: string }) {
  const avatar = image(profile);
  const username = text(profile, ["username", "screen_name", "unique_id"]);
  const displayName =
    text(profile, ["display_name", "full_name", "name", "nickname"]) ?? username ?? "Profile";
  const bio = text(profile, ["bio", "biography", "description", "signature"]);
  const values = metrics(profile, PROFILE_FIELDS);

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        {avatar ? (
          <Image
            src={avatar}
            alt={`Foto profil ${displayName}`}
            width={88}
            height={88}
            unoptimized
            className="h-[88px] w-[88px] rounded-full border border-border object-cover"
          />
        ) : (
          <div className="flex h-[88px] w-[88px] items-center justify-center rounded-full border border-border bg-muted text-2xl font-bold">
            {displayName.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-lg font-bold">{displayName}</h4>
            <Badge variant="info">{platform}</Badge>
            {profile.is_verified === true || profile.verified === true ? (
              <Badge variant="success">Verified</Badge>
            ) : null}
          </div>
          {username ? <p className="mt-1 text-sm text-muted-foreground">@{username}</p> : null}
          {bio ? <p className="mt-2 max-w-3xl text-sm">{bio}</p> : null}
        </div>
      </div>
      {values.length > 0 ? (
        <div className="grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {values.map((metric) => (
            <div key={metric.label} className="bg-background p-4">
              <p className="text-xs text-muted-foreground">{metric.label}</p>
              <p className="mt-1 text-xl font-bold">{metric.value}</p>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function ContentResults({
  items,
  platform,
  compact,
}: {
  items: JsonRecord[];
  platform: string;
  compact: boolean;
}) {
  const [page, setPage] = useState(1);
  const pageSize = compact ? 6 : 12;
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleItems = items.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <section className="space-y-4">
      <div className="mb-3 flex items-center justify-between">
        <h4 className="text-sm font-bold">Content Found</h4>
        <span className="text-xs text-muted-foreground">{items.length} items</span>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visibleItems.map((item, index) => (
          <ContentItem
            key={String(first(item, ["id", "video_id", "post_id", "tweet_id"]) ?? index)}
            item={item}
            platform={platform}
          />
        ))}
      </div>
      {totalPages > 1 ? (
        <Pagination
          page={safePage}
          totalPages={totalPages}
          onPageChange={setPage}
          label="Retrieved content"
        />
      ) : null}
    </section>
  );
}

function ContentItem({ item, platform }: { item: JsonRecord; platform: string }) {
  const thumbnail = image(item);
  const authorRecord =
    (isRecord(item.owner) && item.owner) ||
    (isRecord(item.user) && item.user) ||
    (isRecord(item.author) && item.author) ||
    item;
  const authorAvatar = image(authorRecord);
  const href = link(item);
  const author = text(item, [
    "username",
    "author",
    "owner_username",
    "owner_full_name",
    "screen_name",
    "channelTitle",
    "channel_name",
    "display_name",
  ]);
  const caption =
    text(item, ["caption", "description", "text", "full_text", "rawContent", "title"]) ??
    "Konten tanpa caption";
  const values = metrics(item, CONTENT_FIELDS);

  return (
    <article className="overflow-hidden rounded-md border border-border bg-background">
      {thumbnail ? (
        <div className="relative aspect-video w-full bg-muted">
          <Image src={thumbnail} alt="" fill unoptimized className="object-cover" />
        </div>
      ) : null}
      <div className="space-y-3 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {authorAvatar ? (
              <Image
                src={authorAvatar}
                alt=""
                width={28}
                height={28}
                unoptimized
                className="h-7 w-7 shrink-0 rounded-full border border-border object-cover"
              />
            ) : (
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-bold">
                {(author ?? platform).slice(0, 1).toUpperCase()}
              </div>
            )}
            <span className="truncate text-xs font-semibold">
              {author ? `@${author}` : platform}
            </span>
          </div>
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="text-primary"
              aria-label="Buka konten asli"
              title="Buka konten asli"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          ) : null}
        </div>
        <p className="line-clamp-4 text-sm">{caption}</p>
        {values.length > 0 ? (
          <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
            {values.slice(0, 6).map((metric) => (
              <div key={metric.label}>
                <p className="text-[10px] text-muted-foreground">{metric.label}</p>
                <p className="text-xs font-semibold">{metric.value}</p>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </article>
  );
}

function SingleContentResult({ item, platform }: { item: JsonRecord; platform: string }) {
  const nestedProfile = profileRecord(item);
  if (nestedProfile && nestedProfile !== item) {
    return <ProfileResult profile={nestedProfile} platform={platform} />;
  }
  const values = metrics(item, CONTENT_FIELDS);
  const comments = Array.isArray(item.comments) ? item.comments.filter(isRecord) : [];
  return (
    <section className="space-y-4">
      <ContentItem item={item} platform={platform} />
      {comments.length > 0 ? (
        <div>
          <h4 className="mb-3 flex items-center gap-2 text-sm font-bold">
            <MessageCircle className="h-4 w-4" />
            Komentar ({comments.length})
          </h4>
          <div className="max-h-96 space-y-2 overflow-y-auto">
            {comments.slice(0, 100).map((comment, index) => (
              <div
                key={String(comment.id ?? index)}
                className="rounded-md border border-border p-3 text-xs"
              >
                <p className="font-semibold">
                  {text(comment, ["username", "author", "nickname"]) ?? "User"}
                </p>
                <p className="mt-1">{text(comment, ["text", "comment", "content"]) ?? ""}</p>
              </div>
            ))}
          </div>
        </div>
      ) : values.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Payload selesai diterima. Detail lengkap tersedia pada JSON teknis.
        </p>
      ) : null}
    </section>
  );
}
