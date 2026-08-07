type JsonRecord = Record<string, unknown>;

import { normalizeRelevanceMode, type SearchRelevanceMode } from "./engine-search-query";
import {
  buildDynamicEntityProfile,
  scoreDynamicEntityCandidate,
  type DynamicEntityProfile,
} from "./dynamic-entity-matcher";

export const ENGINE_RESULT_NORMALIZER_VERSION = 9;
const PRIORITY_MEDIA_ACCOUNTS = new Set([
  "detikcom",
  "kompascom",
  "cnnindonesia",
  "tempodotco",
  "liputan6",
  "liputan6dotcom",
  "kumparan",
  "kumparancom",
  "antara.news",
  "antaranewscom",
  "antaranews",
  "metrotv",
  "metro_tv",
  "tvonenews",
  "cnbcindonesia",
  "bisniscom",
  "kontannews",
  "republikaonline",
  "beritasatu",
  "sindonews",
  "idx_channel",
]);
const PRIORITY_MEDIA_SOURCE_ALIASES = new Map<string, string>([
  ["detik", "detikcom"],
  ["detikcom", "detikcom"],
  ["kompas", "kompascom"],
  ["kompascom", "kompascom"],
  ["cnnindonesia", "cnnindonesia"],
  ["tempo", "tempodotco"],
  ["tempoco", "tempodotco"],
  ["tempodotco", "tempodotco"],
  ["liputan6", "liputan6"],
  ["liputan6com", "liputan6"],
  ["kumparan", "kumparan"],
  ["kumparancom", "kumparan"],
  ["antara", "antaranews"],
  ["antaranews", "antaranews"],
  ["antaranewscom", "antaranews"],
  ["metrotv", "metrotv"],
  ["metrotvnews", "metrotv"],
  ["metrotvnewscom", "metrotv"],
  ["tvone", "tvonenews"],
  ["tvonenews", "tvonenews"],
  ["tvonenewscom", "tvonenews"],
  ["cnbcindonesia", "cnbcindonesia"],
  ["cnbcindonesiacom", "cnbcindonesia"],
  ["bisnisindonesia", "bisniscom"],
  ["bisniscom", "bisniscom"],
  ["kontan", "kontannews"],
  ["kontannews", "kontannews"],
  ["kontancoid", "kontannews"],
  ["republika", "republikaonline"],
  ["republikaonline", "republikaonline"],
  ["republikacoid", "republikaonline"],
  ["beritasatu", "beritasatu"],
  ["beritasatucom", "beritasatu"],
  ["sindonews", "sindonews"],
  ["sindonewscom", "sindonews"],
  ["idxchannel", "idx_channel"],
  ["idxchannelcom", "idx_channel"],
]);
const COLLECTION_KEYS = [
  "posts",
  "results",
  "items",
  "tweets",
  "videos",
  "articles",
  "comments",
  "replies",
] as const;
const ENVELOPE_KEYS = ["result", "item", "data"] as const;
const CONTENT_DATE_KEYS = [
  "date",
  "created_at",
  "createdAt",
  "taken_at_iso",
  "taken_at",
  "takenAt",
  "create_time_iso",
  "create_time",
  "createTime",
  "published_at",
  "publishedAt",
  "postedAt",
  "publish_date",
  "publication_date",
  "pubDate",
  "timestamp",
] as const;
const CONTENT_KEYS = new Set([
  "post_id",
  "tweet_id",
  "video_id",
  "shortcode",
  "caption",
  "text",
  "comment",
  "content",
  "full_text",
  "rawContent",
  "description",
  "title",
  "url",
  "permalink",
  "author",
  "username",
  "stats",
  "media",
  "raw",
]);

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Returns a technical upstream failure embedded in an otherwise completed
 * payload. Some scrapers complete their transport job while every retrieval
 * source failed (for example Instagram feed/user returning HTTP 404).
 */
export function engineResultError(value: unknown, depth = 0): string | null {
  if (depth > 8 || value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    const errors = value
      .map((item) => engineResultError(item, depth + 1))
      .filter((item): item is string => Boolean(item));
    return errors.length > 0 ? [...new Set(errors)].join("; ") : null;
  }
  if (!isRecord(value)) return null;

  if (typeof value.error === "string" && value.error.trim()) {
    return value.error.trim();
  }
  if (typeof value.errorMessage === "string" && value.errorMessage.trim()) {
    return value.errorMessage.trim();
  }
  for (const key of ["result", "item", "data", "searched_sources", "retrieval_attempts"]) {
    const nested = engineResultError(value[key], depth + 1);
    if (nested) return nested;
  }
  return null;
}

export function engineResultMatchStatus(value: unknown, depth = 0): string | null {
  if (depth > 8 || value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const status = engineResultMatchStatus(item, depth + 1);
      if (status) return status;
    }
    return null;
  }
  if (!isRecord(value)) return null;
  const raw = value.match_status ?? value.matchStatus;
  if (typeof raw === "string" && raw.trim()) return raw.trim().toUpperCase();
  for (const key of ["result", "item", "data"]) {
    const status = engineResultMatchStatus(value[key], depth + 1);
    if (status) return status;
  }
  return null;
}

function looksLikeContent(value: unknown): value is JsonRecord {
  return isRecord(value) && Object.keys(value).some((key) => CONTENT_KEYS.has(key));
}

function requestedLimit(input: unknown): number | null {
  if (!isRecord(input) || !isRecord(input.params)) return null;
  for (const key of [
    "max_posts",
    "max_articles",
    "max_comments",
    "limit",
    "max_results",
    "max_total",
  ]) {
    const value = input.params[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return Math.trunc(value);
    }
  }
  return null;
}

function requestedActor(input: unknown): string {
  return isRecord(input) && typeof input.actor === "string" ? input.actor : "";
}

function requestedMediaOnly(input: unknown): boolean {
  return isRecord(input) && isRecord(input.params) && input.params.media_only === true;
}

function requestedOfficialSources(input: unknown): Set<string> {
  if (!isRecord(input) || !isRecord(input.params)) return new Set();
  const raw = [input.params.official_media_accounts, input.params.official_media_domains].flatMap(
    (value) => (Array.isArray(value) ? value : []),
  );
  return new Set(
    raw
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim().toLowerCase().replace(/^@/, ""))
      .filter(Boolean),
  );
}

function requestedPreserveUnfiltered(input: unknown): boolean {
  return isRecord(input) && isRecord(input.params) && input.params.preserve_unfiltered === true;
}

function requestedLookbackDays(input: unknown): 7 | 14 | 30 | null {
  if (!isRecord(input) || !isRecord(input.params)) return null;
  const value = Number(input.params.lookback_days ?? input.params.days);
  return value === 7 || value === 14 || value === 30 ? value : null;
}

export function hasExplicitLookbackWindow(input: unknown): boolean {
  return requestedDateWindow(input) !== null || requestedLookbackDays(input) !== null;
}

function parsedDate(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const timestamp = value > 10_000_000_000 ? value : value * 1_000;
    const date = new Date(timestamp);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  if (typeof value !== "string" || !value.trim()) return null;
  const trimmed = value.trim();
  if (/^\d{10,13}$/.test(trimmed)) return parsedDate(Number(trimmed));
  const timestamp = Date.parse(trimmed);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

function contentDate(value: JsonRecord, depth = 0): Date | null {
  for (const key of CONTENT_DATE_KEYS) {
    const date = parsedDate(value[key]);
    if (date) return date;
  }
  if (depth < 4) {
    for (const key of ["raw", "post", "video", "item", "content", "data"]) {
      if (!isRecord(value[key])) continue;
      const date = contentDate(value[key], depth + 1);
      if (date) return date;
    }
  }
  return null;
}

interface RequestedDateWindow {
  from: Date;
  toExclusive: Date;
  fromDate: string;
  toDate: string;
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === trimmed
    ? trimmed
    : null;
}

function requestedDateWindow(input: unknown): RequestedDateWindow | null {
  if (!isRecord(input) || !isRecord(input.params)) return null;
  const fromDate = dateOnly(input.params.date_from ?? input.params.dateFrom);
  const toDate = dateOnly(input.params.date_to ?? input.params.dateTo);
  if (!fromDate || !toDate) return null;
  const configuredOffset = process.env.ENGINE_DATE_TIMEZONE_OFFSET?.trim() || "+07:00";
  const timezoneOffset = /^[+-](?:0\d|1\d|2[0-3]):[0-5]\d$/.test(configuredOffset)
    ? configuredOffset
    : "+07:00";
  const from = new Date(`${fromDate}T00:00:00.000${timezoneOffset}`);
  const toExclusive = new Date(`${toDate}T00:00:00.000${timezoneOffset}`);
  toExclusive.setUTCDate(toExclusive.getUTCDate() + 1);
  return from.getTime() < toExclusive.getTime() ? { from, toExclusive, fromDate, toDate } : null;
}

function requestedRequiredTermGroups(input: unknown): string[][] {
  if (!isRecord(input) || !isRecord(input.params)) return [];
  const raw = input.params.required_term_groups ?? input.params.requiredTermGroups;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(Array.isArray)
    .map((group) =>
      [
        ...new Set(
          group
            .filter((term): term is string => typeof term === "string")
            .map((term) => normalizeSearchText(term))
            .filter(Boolean),
        ),
      ].slice(0, 8),
    )
    .filter((group) => group.length > 0)
    .slice(0, 4);
}

function requestedSearchText(input: unknown): string {
  if (!isRecord(input) || !isRecord(input.params)) return "";
  for (const key of ["keyword", "query", "hashtag", "search"]) {
    const value = input.params[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function requestedLanguage(input: unknown): string {
  if (!isRecord(input) || !isRecord(input.params)) return "";
  const value = input.params.lang ?? input.params.language;
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function requestedEntityPhrase(input: unknown): string {
  return requestedSearchText(input)
    .replace(/(?:^|\s)-(?:filter|is|has):\S+/gi, " ")
    .replace(/(?:^|\s)(?:lang|from|since|until):\S+/gi, " ")
    .replace(/\b(?:OR|AND)\b/gi, " ")
    .replace(/[()"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function compactSearchText(value: string): string {
  return normalizeSearchText(value).replace(/\s+/g, "");
}

function uniqueTerms(terms: string[], limit = 8): string[] {
  return [
    ...new Set(terms.map((term) => normalizeSearchText(term)).filter((term) => term.length >= 2)),
  ].slice(0, limit);
}

function termsPresent(source: string, terms: string[]): boolean {
  const compact = compactSearchText(source);
  return terms.some((term) => {
    const normalized = normalizeSearchText(term);
    return source.includes(normalized) || compact.includes(normalized.replace(/\s+/g, ""));
  });
}

function automaticRequiredTermGroups(input: unknown): string[][] {
  const rawQuery = requestedSearchText(input);
  const normalized = normalizeSearchText(rawQuery);
  if (!normalized) return [];

  const explicitUnits = rawQuery
    .split(/[\r\n,;|]+/)
    .map((item) => normalizeSearchText(item.replace(/^#/, "")))
    .filter((item) => item.length >= 3 && item.split(/\s+/).length <= 6);
  if (explicitUnits.length >= 2) {
    return explicitUnits.slice(0, 4).map((unit) => uniqueTerms([unit]));
  }

  const groups: string[][] = [];
  if (termsPresent(normalized, ["andi amran", "amran sulaiman", "mentan amran", "mentan"])) {
    groups.push(
      uniqueTerms([
        "andi amran",
        "amran sulaiman",
        "mentan amran",
        "menteri pertanian",
        "kementan",
        "amran",
      ]),
    );
  }
  if (termsPresent(normalized, ["prabowo", "presiden prabowo"])) {
    groups.push(uniqueTerms(["prabowo", "presiden prabowo"]));
  }
  if (termsPresent(normalized, ["jokowi", "anies", "ganjar", "mahfud"])) {
    for (const name of ["jokowi", "anies", "ganjar", "mahfud"]) {
      if (termsPresent(normalized, [name])) groups.push(uniqueTerms([name]));
    }
  }
  if (
    termsPresent(normalized, [
      "pabrik gula",
      "pabrik tebu",
      "gula rafinasi",
      "kebun tebu",
      "industri gula",
      "produksi gula",
      "swasembada gula",
      "tebu",
    ])
  ) {
    groups.push(
      uniqueTerms([
        "pabrik gula",
        "pabrik tebu",
        "gula rafinasi",
        "kebun tebu",
        "petani tebu",
        "industri gula",
        "produksi gula",
        "swasembada gula",
      ]),
    );
  }
  if (
    termsPresent(normalized, [
      "wajib memiliki",
      "wajib punya",
      "kewajiban",
      "punya kebun",
      "memiliki kebun",
      "digenjot",
      "produksi",
      "swasembada",
    ])
  ) {
    groups.push(
      uniqueTerms([
        "wajib memiliki",
        "wajib punya",
        "wajib membangun",
        "kewajiban",
        "punya kebun",
        "memiliki kebun",
        "digenjot",
        "swasembada",
      ]),
    );
  }

  const deduped = groups.filter(
    (group, index, values) =>
      values.findIndex((candidate) => candidate.join("|") === group.join("|")) === index,
  );
  return deduped.slice(0, 4);
}

function requestedExcludedTerms(input: unknown): string[] {
  if (!isRecord(input) || !isRecord(input.params)) return [];
  const raw = input.params.excluded_terms ?? input.params.excludedTerms;
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw
        .filter((term): term is string => typeof term === "string")
        .map((term) => normalizeSearchText(term))
        .filter(Boolean),
    ),
  ].slice(0, 30);
}

function automaticExcludedTerms(input: unknown, explicitTerms: string[]): string[] {
  const rawQuery = requestedSearchText(input);
  const normalizedQuery = normalizeSearchText(rawQuery);
  const sugarIssue =
    termsPresent(normalizedQuery, [
      "amran",
      "kementan",
      "gula",
      "tebu",
      "pabrik gula",
      "kebun tebu",
    ]) ||
    explicitTerms.some((term) =>
      termsPresent(term, ["amran", "gula", "tebu", "pabrik gula", "kebun tebu"]),
    );
  if (!sugarIssue) return [];
  return uniqueTerms(
    [
      "gula darah",
      "gula aren",
      "resep",
      "kuliner",
      "promo",
      "jualan",
      "giveaway",
      "fashion",
      "beauty",
      "musik",
      "artis",
    ].filter((term) => !termsPresent(normalizedQuery, [term])),
    30,
  );
}

function collectText(value: unknown, depth = 0): string {
  if (depth > 4 || value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value.map((item) => collectText(item, depth + 1)).join(" ");
  }
  if (!isRecord(value)) return "";
  return contentSearchText(value, depth + 1);
}

function contentSearchText(value: JsonRecord, depth = 0): string {
  if (depth > 4) return "";
  const fragments: string[] = [];
  for (const key of [
    "caption",
    "description",
    "text",
    "full_text",
    "rawContent",
    "title",
    "content",
    "articleBody",
    "ocr",
    "ocr_text",
    "ocrText",
    "transcript",
    "speech",
    "speech_text",
    "speechText",
    "alt",
    "alt_text",
    "altText",
    "username",
    "author",
    "owner_username",
    "screen_name",
  ]) {
    if (typeof value[key] === "string") fragments.push(value[key]);
  }
  for (const key of ["hashtags", "tags", "keywords"]) {
    if (Array.isArray(value[key])) {
      fragments.push(
        value[key].filter((item): item is string => typeof item === "string").join(" "),
      );
    }
  }
  for (const key of [
    "comments",
    "latestComments",
    "topComments",
    "replies",
    "mentions",
    "entities",
  ]) {
    if (value[key] !== undefined) fragments.push(collectText(value[key], depth + 1));
  }
  for (const key of [
    "raw",
    "post",
    "video",
    "tweet",
    "article",
    "item",
    "data",
    "owner",
    "user",
    "card",
    "noteTweet",
    "quotedTweet",
    "retweetedTweet",
  ]) {
    if (isRecord(value[key])) fragments.push(contentSearchText(value[key], depth + 1));
  }
  return normalizeSearchText(fragments.join(" "));
}

/**
 * Text used to validate a discovered post. Comments and replies are excluded:
 * they may discuss the requested entity even when the parent post does not.
 */
function entityCandidateText(value: JsonRecord, depth = 0): string {
  if (depth > 4) return "";
  const fragments: string[] = [];
  for (const key of [
    "caption",
    "description",
    "text",
    "full_text",
    "rawContent",
    "title",
    "content",
    "articleBody",
    "ocr",
    "ocr_text",
    "ocrText",
    "transcript",
    "speech",
    "speech_text",
    "speechText",
    "alt",
    "alt_text",
    "altText",
    "username",
    "owner_username",
    "screen_name",
  ]) {
    if (typeof value[key] === "string") fragments.push(value[key]);
  }
  for (const key of ["hashtags", "tags", "keywords"]) {
    if (Array.isArray(value[key])) {
      fragments.push(
        value[key].filter((item): item is string => typeof item === "string").join(" "),
      );
    }
  }
  for (const key of [
    "raw",
    "post",
    "video",
    "tweet",
    "article",
    "item",
    "data",
    "card",
    "noteTweet",
    "quotedTweet",
  ]) {
    if (isRecord(value[key])) fragments.push(entityCandidateText(value[key], depth + 1));
  }
  return normalizeSearchText(fragments.join(" "));
}

function nestedNumeric(value: JsonRecord, keys: string[], depth = 0): number {
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "number" && Number.isFinite(candidate)) return candidate;
    if (typeof candidate === "bigint") return Number(candidate);
    if (typeof candidate === "string") {
      const parsed = Number(candidate.replace(/[^\d.-]/g, ""));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  if (depth < 3) {
    for (const key of ["stats", "statistics", "raw", "author", "user", "owner"]) {
      if (isRecord(value[key])) {
        const candidate = nestedNumeric(value[key], keys, depth + 1);
        if (candidate > 0) return candidate;
      }
    }
  }
  return 0;
}

function engagementScore(value: JsonRecord): number {
  const views = nestedNumeric(value, [
    "view_count",
    "views",
    "play_count",
    "viewCount",
    "playCount",
    "impressions",
    "impression_count",
  ]);
  const likes = nestedNumeric(value, [
    "like_count",
    "likes",
    "likes_count",
    "likeCount",
    "digg_count",
    "diggCount",
    "favorite_count",
    "favoriteCount",
  ]);
  const comments = nestedNumeric(value, [
    "comment_count",
    "comments_count",
    "commentCount",
    "reply_count",
    "comments",
    "replyCount",
  ]);
  const shares = nestedNumeric(value, [
    "share_count",
    "shareCount",
    "retweet_count",
    "retweetCount",
    "quote_count",
    "quoteCount",
    "shares",
  ]);
  const followers = nestedNumeric(value, [
    "followers_count",
    "follower_count",
    "followersCount",
    "followerCount",
  ]);
  const username = authorUsername(value);
  const mediaBonus = PRIORITY_MEDIA_ACCOUNTS.has(username) ? 1_000_000 : 0;
  const verifiedBonus = isVerifiedAuthor(value) ? 100_000 : 0;
  return (
    mediaBonus +
    verifiedBonus +
    views * 0.01 +
    likes +
    comments * 2 +
    shares * 3 +
    Math.log10(followers + 1) * 10
  );
}

function normalizedEngagementScore(value: JsonRecord): number {
  const views = nestedNumeric(value, [
    "view_count",
    "views",
    "play_count",
    "viewCount",
    "playCount",
  ]);
  const likes = nestedNumeric(value, [
    "like_count",
    "likes",
    "likes_count",
    "likeCount",
    "digg_count",
  ]);
  const comments = nestedNumeric(value, [
    "comment_count",
    "comments_count",
    "commentCount",
    "reply_count",
  ]);
  const shares = nestedNumeric(value, [
    "share_count",
    "shareCount",
    "retweet_count",
    "retweetCount",
    "quote_count",
  ]);
  const saves = nestedNumeric(value, [
    "save_count",
    "saves",
    "bookmark_count",
    "bookmarkCount",
    "favorite_count",
  ]);
  const weighted = views * 0.3 + likes * 0.25 + comments * 0.2 + shares * 0.2 + saves * 0.05;
  return Math.min(100, Math.log10(Math.max(0, weighted) + 1) * 20);
}

function normalizedSemanticHint(value: JsonRecord): number {
  const raw = nestedNumeric(value, [
    "semantic_similarity",
    "semanticSimilarity",
    "semantic_score",
    "semanticScore",
  ]);
  if (raw <= 0) return 0;
  return Math.min(100, raw <= 1 ? raw * 100 : raw);
}

function hasEngagementMetadata(value: JsonRecord, depth = 0): boolean {
  const keys = [
    "view_count",
    "views",
    "play_count",
    "like_count",
    "likes",
    "comment_count",
    "comments_count",
    "reply_count",
    "share_count",
    "retweet_count",
    "quote_count",
  ];
  if (keys.some((key) => Object.prototype.hasOwnProperty.call(value, key))) return true;
  if (depth >= 3) return false;
  return ["stats", "statistics", "raw"].some(
    (key) => isRecord(value[key]) && hasEngagementMetadata(value[key], depth + 1),
  );
}

function passesMinimumEngagement(value: JsonRecord): boolean {
  if (!hasEngagementMetadata(value)) return true;
  const total =
    nestedNumeric(value, ["view_count", "views", "play_count"]) +
    nestedNumeric(value, ["like_count", "likes", "likes_count"]) +
    nestedNumeric(value, ["comment_count", "comments_count", "reply_count"]) +
    nestedNumeric(value, ["share_count", "retweet_count", "quote_count"]);
  if (total > 0) return true;
  const publishedAt = contentDate(value);
  return publishedAt === null || Date.now() - publishedAt.getTime() <= 2 * 60 * 60 * 1_000;
}

function normalizedRelevanceScore(value: JsonRecord, groups: string[][]): number {
  if (groups.length === 0) return 100;
  const searchable = contentSearchText(value);
  const matched = groups.filter((group) => group.some((term) => searchable.includes(term))).length;
  const anchor = groups[0]?.some((term) => searchable.includes(term)) ?? false;
  if (!anchor) return 0;
  return Math.min(100, 70 + (matched / groups.length) * 30);
}

function authorityScore(value: JsonRecord): number {
  if (PRIORITY_MEDIA_ACCOUNTS.has(authorUsername(value))) return 100;
  return isVerifiedAuthor(value) ? 95 : 60;
}

function withRankingScores(value: JsonRecord, groups: string[][]): JsonRecord {
  const relevance = normalizedRelevanceScore(value, groups);
  const engagement = normalizedEngagementScore(value);
  const authority = authorityScore(value);
  const finalScore = relevance * 0.5 + engagement * 0.35 + authority * 0.15;
  return {
    ...value,
    relevance_score: Math.round(relevance * 100) / 100,
    engagement_score: Math.round(engagement * 100) / 100,
    authority_score: authority,
    final_score: Math.round(finalScore * 100) / 100,
    intelligence_score: Math.round(finalScore * 100) / 100,
  };
}

function commentEngagementScore(value: JsonRecord): number {
  const likes = nestedNumeric(value, [
    "like_count",
    "likes",
    "likes_count",
    "likeCount",
    "digg_count",
    "diggCount",
  ]);
  const replies = nestedNumeric(value, [
    "reply_count",
    "replies",
    "replyCount",
    "child_comment_count",
  ]);
  return likes + replies * 0.01;
}

function authorUsername(value: JsonRecord): string {
  for (const source of [value, value.author, value.user, value.owner, value.raw]) {
    if (!isRecord(source)) continue;
    for (const key of ["username", "screen_name", "screenName", "uniqueId", "unique_id"]) {
      const candidate = source[key];
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate.trim().toLowerCase().replace(/^@/, "");
      }
    }
  }
  for (const source of [value, value.raw, value.article]) {
    if (!isRecord(source)) continue;
    for (const key of ["source", "publisher", "source_name", "publication", "author_name"]) {
      const candidate = source[key];
      if (typeof candidate !== "string") continue;
      const alias = PRIORITY_MEDIA_SOURCE_ALIASES.get(
        candidate
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]/g, ""),
      );
      if (alias) return alias;
    }
  }
  return "";
}

function isVerifiedAuthor(value: JsonRecord): boolean {
  for (const source of [value, value.author, value.user, value.owner, value.raw]) {
    if (!isRecord(source)) continue;
    if (
      source.verified === true ||
      source.is_verified === true ||
      source.isVerified === true ||
      source.blue === true
    ) {
      return true;
    }
  }
  return false;
}

function isTwitterRetweet(value: JsonRecord): boolean {
  const raw = isRecord(value.raw) ? value.raw : value;
  const content = contentSearchText(value);
  return (
    raw.is_retweet === true ||
    raw.isRetweet === true ||
    raw.retweeted === true ||
    raw.retweeted_status != null ||
    raw.retweetedTweet != null ||
    /^rt\s+(?:@)?[a-z0-9_]+/i.test(content)
  );
}

function contentIdentity(value: JsonRecord): string {
  for (const key of [
    "image_hash",
    "video_hash",
    "media_hash",
    "audio_fingerprint",
    "perceptual_hash",
  ]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) {
      return `${key}:${candidate.trim().toLowerCase()}`;
    }
  }
  for (const key of ["tweet_id", "post_id", "video_id", "shortcode", "id", "url", "permalink"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return contentSearchText(value).slice(0, 500);
}

function contentFingerprint(value: JsonRecord): string {
  const text = entityCandidateText(value).slice(0, 700);
  if (!text) return "";
  return `${authorUsername(value)}|${text}`;
}

function isTwitterQuoteOrReply(value: JsonRecord): boolean {
  const raw = isRecord(value.raw) ? value.raw : value;
  const quoted =
    raw.is_quote === true ||
    raw.isQuote === true ||
    raw.quoted_status != null ||
    raw.quotedTweet != null ||
    raw.quoted_tweet != null;
  const reply = [
    raw.inReplyToTweetId,
    raw.in_reply_to_status_id,
    raw.in_reply_to_status_id_str,
    raw.inReplyToStatusId,
  ].some((candidate) => candidate !== null && candidate !== undefined && candidate !== "");
  return quoted || reply;
}

function detectedLanguage(value: JsonRecord): string {
  for (const source of [value, value.raw, value.post, value.video, value.tweet]) {
    if (!isRecord(source)) continue;
    for (const key of ["lang", "language", "language_code", "languageCode"]) {
      const candidate = source[key];
      if (typeof candidate === "string" && candidate.trim()) return candidate.trim().toLowerCase();
    }
  }
  return "";
}

function passesLanguage(value: JsonRecord, requested: string): boolean {
  if (!requested || requested === "all" || requested === "any") return true;
  const detected = detectedLanguage(value);
  if (!detected) return true;
  const wanted =
    requested === "id" ? new Set(["id", "in", "id-id", "indonesian"]) : new Set([requested]);
  return wanted.has(detected);
}

function directFieldText(value: JsonRecord, keys: string[], depth = 0): string {
  const fragments: string[] = [];
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "string") fragments.push(candidate);
    else if (Array.isArray(candidate)) fragments.push(collectText(candidate));
  }
  if (depth < 3) {
    for (const key of [
      "raw",
      "post",
      "video",
      "tweet",
      "item",
      "data",
      "owner",
      "user",
      "author",
      "card",
      "noteTweet",
    ]) {
      if (isRecord(value[key])) fragments.push(directFieldText(value[key], keys, depth + 1));
    }
  }
  return normalizeSearchText(fragments.join(" "));
}

function orderedPhraseMatch(text: string, tokens: string[]): boolean {
  if (tokens.length < 2) return false;
  let cursor = 0;
  for (const token of tokens) {
    const index = text.indexOf(token, cursor);
    if (index < 0) return false;
    cursor = index + token.length;
  }
  return true;
}

function tokenCoverage(text: string, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  return tokens.filter((token) => text.includes(token)).length / tokens.length;
}

function freshnessScore(value: JsonRecord): number {
  const date = contentDate(value);
  if (!date) return 45;
  const hours = Math.max(0, (Date.now() - date.getTime()) / 3_600_000);
  return Math.max(0, Math.min(100, 100 * Math.exp(-hours / (24 * 14))));
}

function logScore(weighted: number): number {
  return Math.max(0, Math.min(100, Math.log10(Math.max(0, weighted) + 1) * 18));
}

function platformRelevanceScore(value: JsonRecord, platform: string, entityPhrase: string): number {
  const phrase = normalizeSearchText(entityPhrase.replace(/^[#@]/, ""));
  if (!phrase) return 100;
  const tokens = phrase.split(/\s+/).filter(Boolean);
  const all = entityCandidateText(value);
  if (all.includes(phrase)) return 100;

  const caption = directFieldText(value, [
    "caption",
    "description",
    "text",
    "full_text",
    "rawContent",
    "content",
    "title",
  ]);
  const hashtags = directFieldText(value, ["hashtags", "tags"]);
  const mentions = directFieldText(value, ["mentions", "mentionedUsers"]);
  const ocr = directFieldText(value, ["ocr", "ocr_text", "ocrText", "alt", "alt_text", "altText"]);
  const speech = directFieldText(value, [
    "speech",
    "speech_text",
    "speechText",
    "transcript",
    "asr_text",
    "asrText",
  ]);
  const subtitle = directFieldText(value, [
    "subtitle",
    "subtitles",
    "subtitle_text",
    "subtitleText",
  ]);
  const username = directFieldText(value, [
    "username",
    "screen_name",
    "screenName",
    "uniqueId",
    "unique_id",
  ]);
  const displayName = directFieldText(value, ["display_name", "displayName", "full_name", "name"]);
  const comments = directFieldText(value, [
    "comments",
    "topComments",
    "latestComments",
    "comment_preview",
  ]);
  const conversation = directFieldText(value, [
    "conversation_context",
    "conversationContext",
    "replies",
  ]);
  const thread = directFieldText(value, ["thread_context", "threadContext", "thread"]);
  if (orderedPhraseMatch(all, tokens)) return 94;

  if (platform === "tiktok") {
    if (tokenCoverage(speech, tokens) === 1) return 92;
    if (tokenCoverage(subtitle, tokens) === 1) return 88;
    if (tokenCoverage(ocr, tokens) === 1) return 84;
    if (tokenCoverage(caption, tokens) === 1) return 78;
    if (tokenCoverage(hashtags, tokens) === 1) return 72;
    if (tokenCoverage(mentions, tokens) === 1) return 66;
  } else if (platform === "twitter") {
    if (tokenCoverage(conversation, tokens) === 1) return 92;
    if (tokenCoverage(thread, tokens) === 1) return 88;
    if (tokenCoverage(caption, tokens) === 1) return 82;
    if (tokenCoverage(hashtags, tokens) === 1) return 76;
    if (tokenCoverage(mentions, tokens) === 1) return 70;
  } else {
    if (tokenCoverage(hashtags, tokens) === 1) return 88;
    if (tokenCoverage(ocr, tokens) === 1) return 84;
    if (tokenCoverage(speech, tokens) === 1) return 80;
    if (tokenCoverage(caption, tokens) === 1) return 76;
    if (tokenCoverage(username, tokens) === 1) return 68;
    if (tokenCoverage(displayName, tokens) === 1) return 64;
    if (tokenCoverage(comments, tokens) === 1) return 55;
  }
  return Math.round(tokenCoverage(all, tokens) * 50 * 100) / 100;
}

function socialQualityScore(value: JsonRecord, platform: string): number {
  const caption = directFieldText(value, [
    "caption",
    "description",
    "text",
    "full_text",
    "rawContent",
    "content",
  ]);
  const hashtags = directFieldText(value, ["hashtags", "tags"]).split(/\s+/).filter(Boolean);
  let score = caption ? 100 : 65;
  if (hashtags.length > 30) score -= 30;
  else if (hashtags.length > 15) score -= 12;
  const rawCaption = collectText(value.caption ?? value.description ?? value.text ?? value.content);
  const emojiCount = [...rawCaption].filter((character) =>
    /\p{Extended_Pictographic}/u.test(character),
  ).length;
  if (emojiCount > Math.max(8, rawCaption.length * 0.25)) score -= 20;
  if (/(.)\1{5,}/u.test(rawCaption) || /(?:!|\?){6,}/.test(rawCaption)) score -= 15;
  if (platform === "tiktok") {
    const raw = isRecord(value.raw) ? value.raw : value;
    if (raw.reposted === true || raw.is_repost === true || raw.watermark_repost === true)
      score -= 25;
    const resolution = nestedNumeric(value, ["height", "video_height", "width", "video_width"]);
    if (resolution > 0 && resolution < 360) score -= 15;
  }
  return Math.max(0, Math.min(100, score));
}

function platformEngagementScore(value: JsonRecord, platform: string): number {
  const views = nestedNumeric(value, [
    "view_count",
    "views",
    "play_count",
    "viewCount",
    "playCount",
    "impressions",
  ]);
  const likes = nestedNumeric(value, [
    "like_count",
    "likes",
    "likes_count",
    "likeCount",
    "digg_count",
    "diggCount",
  ]);
  const comments = nestedNumeric(value, [
    "comment_count",
    "comments_count",
    "commentCount",
    "reply_count",
    "replyCount",
  ]);
  const shares = nestedNumeric(value, [
    "share_count",
    "shareCount",
    "retweet_count",
    "retweetCount",
    "shares",
  ]);
  const quotes = nestedNumeric(value, ["quote_count", "quoteCount"]);
  const saves = nestedNumeric(value, [
    "save_count",
    "saves",
    "bookmark_count",
    "bookmarkCount",
    "favorite_count",
    "favoriteCount",
  ]);
  if (platform === "twitter")
    return logScore(comments * 0.4 + quotes * 0.25 + shares * 0.2 + likes * 0.15 + saves * 0.1);
  if (platform === "tiktok")
    return logScore(views * 0.2 + comments * 4 + shares * 5 + saves * 3 + likes);
  return logScore(likes + comments * 3 + views * 0.05 + saves * 3 + shares * 4);
}

function velocityScore(value: JsonRecord): number {
  const date = contentDate(value);
  if (!date) return 0;
  const hours = Math.max(1, (Date.now() - date.getTime()) / 3_600_000);
  const weighted =
    nestedNumeric(value, ["view_count", "views", "play_count", "viewCount", "playCount"]) * 0.15 +
    nestedNumeric(value, ["comment_count", "comments_count", "commentCount"]) * 4 +
    nestedNumeric(value, ["share_count", "shareCount"]) * 5 +
    nestedNumeric(value, ["like_count", "likes", "likeCount"]) * 0.8;
  return logScore(weighted / hours);
}

function conversationQualityScore(value: JsonRecord): number {
  const replies = nestedNumeric(value, ["reply_count", "replyCount"]);
  const quotes = nestedNumeric(value, ["quote_count", "quoteCount"]);
  const verifiedReplies = nestedNumeric(value, ["verified_reply_count", "verifiedReplyCount"]);
  const raw = isRecord(value.raw) ? value.raw : value;
  let score =
    55 + Math.min(30, Math.log10(replies + quotes + 1) * 12) + Math.min(15, verifiedReplies * 3);
  if (raw.possibly_sensitive === true || raw.bot_like === true || raw.automated === true)
    score -= 25;
  return Math.max(0, Math.min(100, score));
}

function platformRankingScores(
  value: JsonRecord,
  platform: string,
  entityPhrase: string,
): JsonRecord {
  const lexicalRelevance = platformRelevanceScore(value, platform, entityPhrase);
  const dynamicRelevance =
    value.entity_match_accepted === true
      ? nestedNumeric(value, ["entity_matching_score", "caption_relevance_score"])
      : 0;
  const relevance = Math.max(lexicalRelevance, dynamicRelevance);
  const engagement = platformEngagementScore(value, platform);
  const freshness = freshnessScore(value);
  const quality = socialQualityScore(value, platform);
  const authorQuality = isVerifiedAuthor(value)
    ? 95
    : Math.min(
        85,
        45 + Math.log10(nestedNumeric(value, ["followers_count", "followersCount"]) + 1) * 8,
      );
  const velocity = platform === "tiktok" ? velocityScore(value) : 0;
  const conversationQuality = platform === "twitter" ? conversationQualityScore(value) : 0;
  const finalScore =
    platform === "tiktok"
      ? relevance * 0.4 +
        engagement * 0.25 +
        velocity * 0.2 +
        freshness * 0.1 +
        authorQuality * 0.05
      : platform === "twitter"
        ? relevance * 0.4 +
          conversationQuality * 0.25 +
          engagement * 0.2 +
          freshness * 0.1 +
          authorQuality * 0.05
        : relevance * 0.45 + engagement * 0.3 + freshness * 0.15 + quality * 0.1;
  const rounded = (number: number) => Math.round(number * 100) / 100;
  return {
    ...value,
    relevance_score: rounded(relevance),
    engagement_score: rounded(engagement),
    freshness_score: rounded(freshness),
    quality_score: rounded(quality),
    ...(platform === "tiktok" ? { velocity_score: rounded(velocity) } : {}),
    ...(platform === "twitter" ? { conversation_quality_score: rounded(conversationQuality) } : {}),
    author_quality_score: rounded(authorQuality),
    final_score: rounded(finalScore),
    intelligence_score: rounded(finalScore),
    ranking_strategy: `${platform}_general_search_v2`,
  };
}

function inferPlatform(payload: JsonRecord, input: unknown): string {
  if (typeof payload.platform === "string" && payload.platform.trim()) {
    return payload.platform.trim().toLowerCase();
  }
  if (requestedActor(input) === "twitter_search_tweets") return "twitter";
  const sample = primaryItems(payload.result)[0];
  if (!sample) return "";
  if ("tweet_id" in sample || "conversation_id" in sample) return "twitter";
  if ("video_id" in sample || "play_count" in sample || "create_time" in sample) return "tiktok";
  if ("shortcode" in sample || "taken_at" in sample || "owner" in sample) return "instagram";
  return "";
}

export function rankGeneralSearchCandidates<T extends Record<string, unknown>>(
  items: T[],
  entityPhrase: string,
): Array<T & JsonRecord> {
  const sorted = items
    .map((item) => {
      const platform = typeof item.platform === "string" ? item.platform.toLowerCase() : "";
      return ["instagram", "tiktok", "twitter"].includes(platform)
        ? platformRankingScores(item, platform, entityPhrase)
        : { ...item };
    })
    .sort((left, right) => Number(right.final_score ?? 0) - Number(left.final_score ?? 0));
  const identities = new Set<string>();
  const fingerprints = new Set<string>();
  const creatorCounts = new Map<string, number>();
  return sorted.filter((item) => {
    const platform = typeof item.platform === "string" ? item.platform.toLowerCase() : "";
    if (!["instagram", "tiktok", "twitter"].includes(platform)) return true;
    if (platform === "twitter" && (isTwitterRetweet(item) || isTwitterQuoteOrReply(item)))
      return false;
    if (Number(item.relevance_score ?? 0) < 50) return false;
    const identity = contentIdentity(item);
    const fingerprint = contentFingerprint(item);
    if (identities.has(identity) || (fingerprint && fingerprints.has(fingerprint))) return false;
    identities.add(identity);
    if (fingerprint) fingerprints.add(fingerprint);
    const creator = `${platform}:${authorUsername(item) || identity}`;
    const count = creatorCounts.get(creator) ?? 0;
    if (count >= 2) return false;
    creatorCounts.set(creator, count + 1);
    return true;
  }) as Array<T & JsonRecord>;
}

function matchesSelectedOfficialSource(value: JsonRecord, allowed: Set<string>): boolean {
  if (allowed.size === 0) return PRIORITY_MEDIA_ACCOUNTS.has(authorUsername(value));
  const username = authorUsername(value);
  if (username && allowed.has(username)) return true;
  for (const source of [value, value.raw, value.article]) {
    if (!isRecord(source)) continue;
    for (const key of ["url", "permalink", "source_url", "link"]) {
      const candidate = source[key];
      if (typeof candidate !== "string") continue;
      try {
        const hostname = new URL(candidate).hostname.toLowerCase().replace(/^www\./, "");
        if ([...allowed].some((entry) => hostname === entry || hostname.endsWith(`.${entry}`))) {
          return true;
        }
      } catch {
        // Non-URL source values are ignored.
      }
    }
  }
  return false;
}

function filterDeduplicateAndRank(
  value: unknown,
  excludeRetweets: boolean,
  mediaOnly: boolean,
  allowedOfficialSources: Set<string>,
  groups: string[][],
  platform: string,
  relevanceMode: SearchRelevanceMode,
  entityPhrase: string,
  language: string,
  preferPriorityMedia = true,
  depth = 0,
): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      const score = preferPriorityMedia ? engagementScore : commentEngagementScore;
      const useGeneralSocialRanking =
        preferPriorityMedia &&
        !mediaOnly &&
        ["instagram", "tiktok", "twitter"].includes(platform) &&
        (relevanceMode === "broad" || platform === "instagram");
      const scored = value
        .filter(looksLikeContent)
        .filter(
          (item) =>
            !(excludeRetweets && (isTwitterRetweet(item) || isTwitterQuoteOrReply(item))) &&
            passesMinimumEngagement(item) &&
            passesLanguage(item, language),
        )
        .map((item) =>
          preferPriorityMedia
            ? useGeneralSocialRanking
              ? platformRankingScores(item, platform, entityPhrase)
              : withRankingScores(item, groups)
            : item,
        )
        .filter(
          (item) =>
            !useGeneralSocialRanking ||
            item.entity_match_accepted === true ||
            Number(item.relevance_score ?? 0) >= 50,
        );
      const sorted = scored.sort((left, right) => {
        if (!preferPriorityMedia) return score(right) - score(left);
        const finalDifference = Number(right.final_score ?? 0) - Number(left.final_score ?? 0);
        if (finalDifference !== 0) return finalDifference;
        for (const keys of [
          ["view_count", "views", "play_count"],
          ["comment_count", "comments_count"],
          ["like_count", "likes", "likes_count"],
        ]) {
          const difference = nestedNumeric(right, keys) - nestedNumeric(left, keys);
          if (difference !== 0) return difference;
        }
        return (contentDate(right)?.getTime() ?? 0) - (contentDate(left)?.getTime() ?? 0);
      });
      const identities = new Set<string>();
      const fingerprints = new Set<string>();
      const ranked = sorted.filter((item) => {
        const identity = contentIdentity(item);
        const fingerprint = contentFingerprint(item);
        if (identities.has(identity) || (fingerprint && fingerprints.has(fingerprint)))
          return false;
        identities.add(identity);
        if (fingerprint) fingerprints.add(fingerprint);
        return true;
      });
      if (!preferPriorityMedia) return ranked;
      const priorityMedia = ranked.filter((item) =>
        matchesSelectedOfficialSource(item, allowedOfficialSources),
      );
      const selected = mediaOnly ? priorityMedia : ranked;
      if (!useGeneralSocialRanking) return selected;
      const creatorCounts = new Map<string, number>();
      return selected.filter((item) => {
        const creator = authorUsername(item) || `unknown:${contentIdentity(item)}`;
        const count = creatorCounts.get(creator) ?? 0;
        if (count >= 2) return false;
        creatorCounts.set(creator, count + 1);
        return true;
      });
    }
    return value.map((item) =>
      filterDeduplicateAndRank(
        item,
        excludeRetweets,
        mediaOnly,
        allowedOfficialSources,
        groups,
        platform,
        relevanceMode,
        entityPhrase,
        language,
        preferPriorityMedia,
        depth + 1,
      ),
    );
  }
  if (!isRecord(value)) return value;
  const ranked: JsonRecord = { ...value };
  for (const key of [...COLLECTION_KEYS, ...ENVELOPE_KEYS]) {
    if (value[key] !== undefined) {
      ranked[key] = filterDeduplicateAndRank(
        value[key],
        excludeRetweets,
        mediaOnly,
        allowedOfficialSources,
        groups,
        platform,
        relevanceMode,
        entityPhrase,
        language,
        preferPriorityMedia,
        depth + 1,
      );
      if (Array.isArray(ranked[key]))
        updateCollectionCounts(ranked, primaryItems(ranked[key]).length);
    }
  }
  return ranked;
}

function filterByRelevance(
  value: unknown,
  groups: string[][],
  excludedTerms: string[],
  policy: RelevancePolicy,
  depth = 0,
): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      return value.filter((item) => {
        if (!looksLikeContent(item)) return false;
        const searchable = contentSearchText(item);
        const matchedGroups = groups.filter((group) =>
          group.some((term) => searchable.includes(term)),
        ).length;
        const anchorMatched =
          !policy.anchorRequired ||
          groups.length === 0 ||
          groups[0]!.some((term) => searchable.includes(term));
        const mandatoryGroupsMatched = policy.mandatoryGroupIndexes.every((index) =>
          groups[index]?.some((term) => searchable.includes(term)),
        );
        return (
          anchorMatched &&
          mandatoryGroupsMatched &&
          matchedGroups >= policy.minimumGroupMatches &&
          excludedTerms.every((term) => !searchable.includes(term))
        );
      });
    }
    return value.map((item) => filterByRelevance(item, groups, excludedTerms, policy, depth + 1));
  }
  if (!isRecord(value)) return value;
  const filtered: JsonRecord = { ...value };
  for (const key of COLLECTION_KEYS) {
    if (Array.isArray(value[key])) {
      filtered[key] = filterByRelevance(value[key], groups, excludedTerms, policy, depth + 1);
      updateCollectionCounts(filtered, primaryItems(filtered[key]).length);
    }
  }
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) {
      filtered[key] = filterByRelevance(value[key], groups, excludedTerms, policy, depth + 1);
    }
  }
  return filtered;
}

function filterByDynamicEntity(value: unknown, profile: DynamicEntityProfile, depth = 0): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      return value
        .filter(looksLikeContent)
        .map((item) => {
          const score = scoreDynamicEntityCandidate(
            entityCandidateText(item),
            profile,
            normalizedEngagementScore(item),
            normalizedSemanticHint(item),
          );
          return {
            ...item,
            dynamic_entity_matching: true,
            entity_type: profile.entityType,
            entity_match_type: score.matchType,
            matched_entity_tokens: score.matchedTokenCount,
            entity_matching_score: score.entityMatching,
            semantic_context_score: score.semanticContext,
            caption_relevance_score: score.captionRelevance,
            engagement_score: score.engagement,
            final_score: score.finalScore,
            intelligence_score: score.finalScore,
            entity_match_accepted: score.accepted,
          };
        })
        .filter((item) => item.entity_match_accepted)
        .sort((left, right) => right.final_score - left.final_score);
    }
    return value.map((item) => filterByDynamicEntity(item, profile, depth + 1));
  }
  if (!isRecord(value)) return value;

  const filtered: JsonRecord = { ...value };
  for (const key of COLLECTION_KEYS) {
    if (!Array.isArray(value[key])) continue;
    filtered[key] = filterByDynamicEntity(value[key], profile, depth + 1);
    updateCollectionCounts(filtered, primaryItems(filtered[key]).length);
  }
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) {
      filtered[key] = filterByDynamicEntity(value[key], profile, depth + 1);
    }
  }
  return filtered;
}

interface RelevancePolicy {
  minimumGroupMatches: number;
  anchorRequired: boolean;
  mandatoryGroupIndexes: number[];
}

function relevancePolicy(groups: string[][], mode: SearchRelevanceMode): RelevancePolicy {
  if (groups.length === 0) {
    return { minimumGroupMatches: 0, anchorRequired: false, mandatoryGroupIndexes: [] };
  }
  void mode;
  return {
    // Both modes require the requested actor/topic. "Media Resmi" changes the
    // source allow-list, not the meaning of the keyword.
    minimumGroupMatches: 1,
    anchorRequired: true,
    mandatoryGroupIndexes: [0],
  };
}

function updateCollectionCounts(value: JsonRecord, count: number): void {
  for (const key of [
    "total_fetched",
    "total_results",
    "total_items",
    "returned_posts",
    "records",
    "count",
  ]) {
    if (key in value && typeof value[key] === "number") value[key] = count;
  }
}

function filterByLookback(value: unknown, cutoff: Date, depth = 0): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      return value.filter((item) => {
        if (!looksLikeContent(item)) return false;
        const date = contentDate(item);
        return date === null || date.getTime() >= cutoff.getTime();
      });
    }
    return value.map((item) => filterByLookback(item, cutoff, depth + 1));
  }
  if (!isRecord(value)) return value;

  const filtered: JsonRecord = { ...value };
  for (const key of COLLECTION_KEYS) {
    if (Array.isArray(value[key])) {
      filtered[key] = filterByLookback(value[key], cutoff, depth + 1);
      updateCollectionCounts(filtered, primaryItems(filtered[key]).length);
    }
  }
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) {
      filtered[key] = filterByLookback(value[key], cutoff, depth + 1);
    }
  }
  return filtered;
}

function filterByDateWindow(value: unknown, window: RequestedDateWindow, depth = 0): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      return value.filter((item) => {
        if (!looksLikeContent(item)) return false;
        const date = contentDate(item);
        return (
          date !== null &&
          date.getTime() >= window.from.getTime() &&
          date.getTime() < window.toExclusive.getTime()
        );
      });
    }
    return value.map((item) => filterByDateWindow(item, window, depth + 1));
  }
  if (!isRecord(value)) return value;

  const filtered: JsonRecord = { ...value };
  for (const key of COLLECTION_KEYS) {
    if (Array.isArray(value[key])) {
      filtered[key] = filterByDateWindow(value[key], window, depth + 1);
      updateCollectionCounts(filtered, primaryItems(filtered[key]).length);
    }
  }
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) {
      filtered[key] = filterByDateWindow(value[key], window, depth + 1);
    }
  }
  return filtered;
}

function primaryItems(value: unknown, depth = 0): JsonRecord[] {
  if (depth > 8) return [];
  if (Array.isArray(value)) {
    const direct = value.filter(looksLikeContent);
    if (direct.length > 0) return direct;
    return value.flatMap((item) => primaryItems(item, depth + 1));
  }
  if (!isRecord(value)) return [];
  for (const key of COLLECTION_KEYS) {
    const candidate = value[key];
    if (Array.isArray(candidate)) {
      const direct = candidate.filter(looksLikeContent);
      if (direct.length > 0 || candidate.length === 0) return direct;
      const nested = candidate.flatMap((item) => primaryItems(item, depth + 1));
      if (nested.length > 0) return nested;
    }
  }
  for (const key of ENVELOPE_KEYS) {
    const nested = primaryItems(value[key], depth + 1);
    if (nested.length > 0) return nested;
  }
  return [];
}

function capResult(value: unknown, remaining: { value: number }, depth = 0): unknown {
  if (depth > 8 || remaining.value <= 0) {
    return Array.isArray(value) ? [] : value;
  }
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      const selected = value.slice(0, remaining.value);
      remaining.value -= selected.length;
      return selected;
    }
    return value.map((item) => capResult(item, remaining, depth + 1));
  }
  if (!isRecord(value)) return value;

  const normalized: JsonRecord = { ...value };
  for (const key of COLLECTION_KEYS) {
    if (Array.isArray(value[key])) {
      normalized[key] = capResult(value[key], remaining, depth + 1);
      const count = primaryItems(normalized[key]).length;
      if ("total_fetched" in normalized) normalized.total_fetched = count;
      if ("total_results" in normalized) normalized.total_results = count;
      if ("total_items" in normalized) normalized.total_items = count;
      return normalized;
    }
  }
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) {
      normalized[key] = capResult(value[key], remaining, depth + 1);
    }
  }
  return normalized;
}

/**
 * Keeps engine-owned summary fields aligned with the collection after Core API
 * date/relevance filtering. An empty search is a valid completed transport job
 * and is explicitly marked NO_MATCH so the retry controller does not mistake
 * it for an upstream SOURCE_ERROR.
 */
function synchronizeSearchMetadata(value: unknown, actor: string, depth = 0): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    return value.map((item) => synchronizeSearchMetadata(item, actor, depth + 1));
  }
  if (!isRecord(value)) return value;

  const synchronized: JsonRecord = { ...value };
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) {
      synchronized[key] = synchronizeSearchMetadata(value[key], actor, depth + 1);
    }
  }

  for (const key of COLLECTION_KEYS) {
    if (!Array.isArray(value[key])) continue;
    synchronized[key] = synchronizeSearchMetadata(value[key], actor, depth + 1);
    const count = primaryItems(synchronized[key]).length;
    updateCollectionCounts(synchronized, count);

    if (isRecord(synchronized.summary)) {
      const summary = { ...synchronized.summary };
      updateCollectionCounts(summary, count);
      if (key === "posts") summary.returned_posts = count;
      synchronized.summary = summary;
    }

    const isSearchCollection =
      (actor === "keyword_search" ||
        actor === "hashtag_search" ||
        actor === "twitter_search_tweets") &&
      key !== "comments" &&
      key !== "replies";
    if (isSearchCollection && count === 0) {
      synchronized.success = true;
      synchronized.match_status = "NO_MATCH";
      synchronized.error_type = null;
      if (!synchronized.message) {
        synchronized.message = "NO_MATCH: sumber berhasil diambil tetapi tidak ada posting cocok";
      }
    } else if (isSearchCollection && count > 0) {
      synchronized.success = true;
      synchronized.match_status = "MATCHED";
    }
  }
  return synchronized;
}

export function engineResultItems(payload: unknown): unknown[] {
  const result = isRecord(payload) && "result" in payload ? payload.result : payload;
  return primaryItems(result);
}

export function engineResultRecords(payload: unknown): number {
  const items = engineResultItems(payload);
  if (items.length > 0) return items.length;
  if (isRecord(payload)) {
    for (const key of ["records", "total_items", "total_fetched", "total_results"]) {
      const value = payload[key];
      if (typeof value === "number" && Number.isFinite(value)) {
        return Math.max(0, Math.trunc(value));
      }
    }
  }
  return 0;
}

export function normalizeEngineResult(payload: unknown, input: unknown): unknown {
  if (!isRecord(payload) || !("result" in payload)) return payload;
  const limit = requestedLimit(input);
  const explicitWindow = requestedDateWindow(input);
  const lookbackDays = requestedLookbackDays(input);
  const relevanceMode =
    isRecord(input) && isRecord(input.params)
      ? normalizeRelevanceMode(input.params.relevance_mode ?? input.params.search_scope)
      : "strict";
  const explicitRequiredTermGroups = requestedRequiredTermGroups(input);
  const requiredTermGroups =
    explicitRequiredTermGroups.length > 0
      ? explicitRequiredTermGroups
      : relevanceMode === "broad"
        ? []
        : automaticRequiredTermGroups(input);
  const explicitExcludedTerms = requestedExcludedTerms(input);
  const excludedTerms = uniqueTerms(
    [
      ...explicitExcludedTerms,
      ...(relevanceMode === "broad"
        ? []
        : automaticExcludedTerms(input, requiredTermGroups.flat())),
    ],
    30,
  );
  const actor = requestedActor(input);
  const commentActor = /(?:comment|repl)/i.test(actor);
  const mediaOnly = requestedMediaOnly(input);
  const platform = inferPlatform(payload, input);
  const dynamicEntityProfile =
    platform === "instagram" && actor === "keyword_search" && !mediaOnly
      ? buildDynamicEntityProfile(requestedSearchText(input))
      : null;
  const officialSources = requestedOfficialSources(input);
  const preserveUnfiltered = requestedPreserveUnfiltered(input);
  const entityPhrase = requestedEntityPhrase(input);
  const language = requestedLanguage(input);
  const policy = relevancePolicy(requiredTermGroups, relevanceMode);
  const cutoff =
    explicitWindow !== null || lookbackDays === null
      ? null
      : new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1_000);
  const dateFiltered =
    explicitWindow !== null
      ? filterByDateWindow(payload.result, explicitWindow)
      : cutoff === null
        ? payload.result
        : filterByLookback(payload.result, cutoff);
  const relevanceFiltered =
    dynamicEntityProfile !== null
      ? dateFiltered
      : requiredTermGroups.length > 0 || excludedTerms.length > 0
        ? filterByRelevance(dateFiltered, requiredTermGroups, excludedTerms, policy)
        : dateFiltered;
  const entityFiltered =
    dynamicEntityProfile === null
      ? relevanceFiltered
      : filterByDynamicEntity(relevanceFiltered, dynamicEntityProfile);
  const platformRanked = commentActor
    ? filterDeduplicateAndRank(
        entityFiltered,
        false,
        false,
        officialSources,
        requiredTermGroups,
        platform,
        relevanceMode,
        entityPhrase,
        language,
        false,
      )
    : actor === "twitter_search_tweets" || actor === "keyword_search" || actor === "hashtag_search"
      ? filterDeduplicateAndRank(
          entityFiltered,
          actor === "twitter_search_tweets",
          mediaOnly,
          officialSources,
          requiredTermGroups,
          platform,
          relevanceMode,
          entityPhrase,
          language,
        )
      : entityFiltered;
  const cappedResult =
    limit === null ? platformRanked : capResult(platformRanked, { value: limit });
  const result = synchronizeSearchMetadata(cappedResult, actor);
  const records = primaryItems(result).length;
  return {
    ...payload,
    normalizerVersion: ENGINE_RESULT_NORMALIZER_VERSION,
    records,
    result,
    ...(!preserveUnfiltered && (requiredTermGroups.length > 0 || excludedTerms.length > 0)
      ? {
          relevanceFilter: {
            requiredTermGroups,
            excludedTerms,
            strict: policy.minimumGroupMatches === requiredTermGroups.length,
            mode: relevanceMode,
            minimumGroupMatches: policy.minimumGroupMatches,
            anchorRequired: policy.anchorRequired,
            mandatoryGroupIndexes: policy.mandatoryGroupIndexes,
            source: explicitRequiredTermGroups.length > 0 ? "explicit" : "automatic",
          },
        }
      : {}),
    ...(preserveUnfiltered
      ? { relevanceFilter: { bypassed: true, reason: "dataset-corpus" } }
      : {}),
    ...(dynamicEntityProfile !== null
      ? {
          entityMatching: {
            strategy: "dynamic_entity_matching",
            entityType: dynamicEntityProfile.entityType,
            primaryPhrase: dynamicEntityProfile.primaryPhrase,
            aliases: dynamicEntityProfile.aliases,
            nearPhraseDistance: 3,
            scoreThreshold: 55,
            weights: {
              entityMatching: 0.4,
              semanticContext: 0.3,
              captionRelevance: 0.2,
              engagement: 0.1,
            },
          },
        }
      : {}),
    ...(explicitWindow !== null
      ? {
          dateWindow: {
            from: explicitWindow.fromDate,
            to: explicitWindow.toDate,
            strict: true,
          },
        }
      : lookbackDays === null
        ? {}
        : {
            dateWindow: {
              lookbackDays,
              from: cutoff?.toISOString() ?? null,
              to: new Date().toISOString(),
              strict: false,
            },
          }),
  };
}
