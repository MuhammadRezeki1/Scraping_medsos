import type { EngineJobResult } from "@sios/engine-contracts";

type JsonRecord = Record<string, unknown>;
export type SocialMetric = "likes" | "comments" | "views";
export type RankedPlatform = "instagram" | "tiktok" | "twitter";

export interface RankedSocialPost {
  platform: RankedPlatform;
  url: string;
  author: string;
  caption: string;
  publishedAt: string;
  likes: number;
  comments: number;
  views: number;
  shares: number;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function first(record: JsonRecord, names: string[]) {
  for (const name of names) {
    const value = record[name];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function text(record: JsonRecord, names: string[]) {
  const value = first(record, names);
  return typeof value === "string" ? value.trim() : "";
}

function numeric(record: JsonRecord, names: string[]) {
  const stats = isRecord(record.stats)
    ? record.stats
    : isRecord(record.statistics)
      ? record.statistics
      : undefined;
  const value = first(record, names) ?? (stats ? first(stats, names) : undefined);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return 0;
  const normalized = value.trim().toLowerCase().replace(/\s/g, "").replace(",", ".");
  const match = normalized.match(/^(-?\d+(?:\.\d+)?)(rb|ribu|jt|juta|k|m)?$/);
  if (!match) return Number(normalized.replace(/[^\d.-]/g, "")) || 0;
  const amount = Number(match[1]);
  const suffix = match[2];
  const multiplier =
    suffix === "rb" || suffix === "ribu" || suffix === "k"
      ? 1_000
      : suffix === "jt" || suffix === "juta" || suffix === "m"
        ? 1_000_000
        : 1;
  return amount * multiplier;
}

function postUrl(record: JsonRecord) {
  const value = text(record, [
    "url",
    "post_url",
    "video_url",
    "permalink",
    "webVideoUrl",
    "source_url",
    "share_url",
    "tweet_url",
    "expanded_url",
  ]);
  return /^https?:\/\//i.test(value) ? value : "";
}

function candidateRecords(value: unknown, depth = 0): JsonRecord[] {
  if (depth > 8) return [];
  if (Array.isArray(value)) {
    return value.flatMap((item) => candidateRecords(item, depth + 1));
  }
  if (!isRecord(value)) return [];
  const merged = ["post", "video", "item", "raw", "content"].reduce<JsonRecord>(
    (current, key) => (isRecord(value[key]) ? { ...current, ...value[key] } : current),
    value,
  );
  const own = postUrl(merged) ? [merged] : [];
  const nested = ["posts", "videos", "items", "results", "result", "data"].flatMap((key) => [
    ...candidateRecords(value[key], depth + 1),
    ...(merged[key] === value[key] ? [] : candidateRecords(merged[key], depth + 1)),
  ]);
  return [...own, ...nested];
}

function publishedAt(record: JsonRecord) {
  const raw = first(record, [
    "date",
    "created_at",
    "taken_at_iso",
    "create_time_iso",
    "published_at",
    "timestamp",
    "create_time",
    "taken_at",
  ]);
  if (typeof raw === "number") {
    const millis = raw < 10_000_000_000 ? raw * 1_000 : raw;
    const parsed = new Date(millis);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : "";
  }
  if (typeof raw !== "string" || !raw.trim()) return "";
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : raw;
}

export function extractRankedSocialPosts(results: EngineJobResult[]): RankedSocialPost[] {
  const unique = new Map<string, RankedSocialPost>();
  for (const result of results) {
    const platform = String(result.platform).toLocaleLowerCase();
    if (platform !== "instagram" && platform !== "tiktok" && platform !== "twitter") continue;
    if (result.actor && /comment|repl(?:y|ies)|profile|stat|like/i.test(result.actor)) continue;
    for (const record of candidateRecords(result.result)) {
      const url = postUrl(record);
      if (!url) continue;
      const owner = isRecord(record.owner) ? record.owner : undefined;
      const user = isRecord(record.user) ? record.user : undefined;
      const authorRecord = owner ?? user ?? record;
      const post: RankedSocialPost = {
        platform,
        url,
        author:
          text(record, ["username", "owner_username", "author", "screen_name"]) ||
          text(authorRecord, ["username", "nickname", "name", "full_name"]),
        caption: text(record, ["caption", "description", "text", "title", "full_text"]),
        publishedAt: publishedAt(record),
        likes: numeric(record, [
          "digg_count",
          "diggCount",
          "like_count",
          "likes_count",
          "likeCount",
          "likes",
          "favorite_count",
          "favoriteCount",
        ]),
        comments: numeric(record, [
          "comment_count",
          "comments_count",
          "commentCount",
          "comment_count_total",
          "reply_count",
        ]),
        views: numeric(record, [
          "play_count",
          "playCount",
          "view_count",
          "views",
          "viewCount",
          "impressions",
          "impression_count",
        ]),
        shares: numeric(record, [
          "share_count",
          "shareCount",
          "shares",
          "retweet_count",
          "retweetCount",
          "quote_count",
        ]),
      };
      const previous = unique.get(url);
      if (
        !previous ||
        post.likes + post.comments + post.views >
          previous.likes + previous.comments + previous.views
      ) {
        unique.set(url, post);
      }
    }
  }
  return [...unique.values()];
}

export function topSocialPosts(
  posts: RankedSocialPost[],
  platform: RankedPlatform,
  metric: SocialMetric,
) {
  return posts
    .filter((post) => post.platform === platform)
    .sort((left, right) => right[metric] - left[metric])
    .slice(0, 10);
}

function xml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildSocialRankingWorkbook(posts: RankedSocialPost[]) {
  const metricLabels: Record<SocialMetric, string> = {
    likes: "Likes",
    comments: "Komentar",
    views: "Views",
  };
  const header = [
    "Peringkat",
    "Platform",
    "Dasar Ranking",
    "Link Postingan",
    "Akun",
    "Caption",
    "Tanggal",
    "Likes",
    "Komentar",
    "Views",
    "Shares",
  ];
  const worksheet = (
    name: string,
    rows: Array<RankedSocialPost & { rank: number; ranking: string }>,
  ) => {
    const rowXml = [
      header,
      ...rows.map((post) => [
        post.rank,
        post.platform,
        post.ranking,
        post.url,
        post.author,
        post.caption,
        post.publishedAt,
        post.likes,
        post.comments,
        post.views,
        post.shares,
      ]),
    ]
      .map(
        (row, rowIndex) =>
          `<Row>${row
            .map((cell, cellIndex) => {
              const isNumber = typeof cell === "number";
              const href = rowIndex > 0 && cellIndex === 3 ? ` ss:HRef="${xml(cell)}"` : "";
              return `<Cell${href}><Data ss:Type="${isNumber ? "Number" : "String"}">${xml(cell)}</Data></Cell>`;
            })
            .join("")}</Row>`,
      )
      .join("");
    return `<Worksheet ss:Name="${xml(name)}"><Table>${rowXml}</Table></Worksheet>`;
  };
  const allRows = [...posts]
    .sort(
      (left, right) =>
        right.likes + right.comments + right.views - (left.likes + left.comments + left.views),
    )
    .map((post, index) => ({ ...post, rank: index + 1, ranking: "Semua hasil" }));
  const platforms = (["instagram", "tiktok", "twitter"] as const).filter((platform) =>
    posts.some((post) => post.platform === platform),
  );
  const sheets = [
    worksheet("Semua Data", allRows),
    ...platforms.flatMap((platform) =>
      (["likes", "comments", "views"] as const).map((metric) => {
        const rows = topSocialPosts(posts, platform, metric).map((post, index) => ({
          ...post,
          rank: index + 1,
          ranking: metricLabels[metric],
        }));
        const prefix = platform === "instagram" ? "IG" : platform === "tiktok" ? "TikTok" : "X";
        const name = `${prefix} ${metricLabels[metric]}`;
        return worksheet(name, rows);
      }),
    ),
  ];
  const workbook = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheets.join("")}</Workbook>`;
  return workbook;
}

export function downloadSocialRankingExcel(posts: RankedSocialPost[]) {
  const workbook = buildSocialRankingWorkbook(posts);
  const blob = new Blob([workbook], { type: "application/vnd.ms-excel;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  const platforms = [...new Set(posts.map((post) => post.platform))].join("-");
  anchor.download = `top-10-${platforms || "social"}-${new Date().toISOString().slice(0, 10)}.xls`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
