type JsonRecord = Record<string, unknown>;

import { normalizeRelevanceMode, type SearchRelevanceMode } from "./engine-search-query";
import {
  buildDynamicEntityProfile,
  scoreDynamicEntityCandidate,
  type DynamicEntityProfile,
} from "./dynamic-entity-matcher";
import { resolveEvidenceQuery } from "./evidence-query-resolution";

export const ENGINE_RESULT_NORMALIZER_VERSION = 28;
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
  "vivacoid",
  "wartaekonomi",
  "tribunnews",
  "okezonecom",
  "jpnncom",
]);
const PRIORITY_MEDIA_SOURCE_ALIASES = new Map<string, string>([
  ["20detik", "detikcom"],
  ["detik", "detikcom"],
  ["detikcom", "detikcom"],
  ["detikfinance", "detikcom"],
  ["detikhealth", "detikcom"],
  ["detiknews", "detikcom"],
  ["kompas", "kompascom"],
  ["kompascom", "kompascom"],
  ["kompastv", "kompascom"],
  ["cnnindonesia", "cnnindonesia"],
  ["cnnindonesiacom", "cnnindonesia"],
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
  ["kontantv", "kontannews"],
  ["kontannews", "kontannews"],
  ["kontancoid", "kontannews"],
  ["republika", "republikaonline"],
  ["republikaonline", "republikaonline"],
  ["republikacoid", "republikaonline"],
  ["beritasatu", "beritasatu"],
  ["beritasatucom", "beritasatu"],
  ["sindonews", "sindonews"],
  ["sindonewscom", "sindonews"],
  ["sindonewsnasional", "sindonews"],
  ["idxchannel", "idx_channel"],
  ["idxchannelcom", "idx_channel"],
  ["viva", "vivacoid"],
  ["vivacoid", "vivacoid"],
  ["vivamedan", "vivacoid"],
  ["vivajatim", "vivacoid"],
  ["wartaekonomi", "wartaekonomi"],
  ["wartaekonomicoid", "wartaekonomi"],
  ["tribunnews", "tribunnews"],
  ["tribunnewscom", "tribunnews"],
  ["tribunjakarta", "tribunnews"],
  ["tribunjakartacom", "tribunnews"],
  ["wartakotalive", "tribunnews"],
  ["wartakotalivecom", "tribunnews"],
  ["serambinews", "tribunnews"],
  ["serambinewscom", "tribunnews"],
  ["tribunstyle", "tribunnews"],
  ["tribunstylecom", "tribunnews"],
  ["okezone", "okezonecom"],
  ["okezonecom", "okezonecom"],
  ["newsokezonecom", "okezonecom"],
  ["jpnn", "jpnncom"],
  ["jpnncom", "jpnncom"],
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
  "hashtag",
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
  const datasetHarvest =
    input.params.preserve_unfiltered === true || input.params.dataset_require_all_terms === true;
  const keys = datasetHarvest
    ? [
        "dataset_collection_limit",
        "max_posts",
        "max_articles",
        "limit",
        "max_results",
        "max_total",
        "asre_requested_output",
      ]
    : [
        "asre_requested_output",
        "max_posts",
        "max_articles",
        "max_comments",
        "limit",
        "max_results",
        "max_total",
      ];
  for (const key of keys) {
    const value = input.params[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return Math.trunc(value);
    }
  }
  return null;
}

/**
 * Schedule collection is a corpus harvest, not an engagement-qualified feed.
 * The scheduler marks these requests with schedule_output_limit so the final
 * report can apply its own platform/query/date filters after ingestion.
 */
function requestedScheduleInclusive(input: unknown): boolean {
  if (!isRecord(input) || !isRecord(input.params)) return false;
  const value = input.params.schedule_output_limit;
  return (
    (typeof value === "number" && Number.isFinite(value) && value > 0) ||
    input.params.crawl_mode === "SCHEDULE_REFRESH"
  );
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
      .flatMap((value) => {
        const normalized = value.trim().toLowerCase().replace(/^@/, "");
        const compact = normalized.replace(/[^a-z0-9]/g, "");
        const alias = PRIORITY_MEDIA_SOURCE_ALIASES.get(compact);
        return [normalized, compact, alias];
      })
      .filter((value): value is string => typeof value === "string")
      .filter(Boolean),
  );
}

function requestedPreserveUnfiltered(input: unknown): boolean {
  return isRecord(input) && isRecord(input.params) && input.params.preserve_unfiltered === true;
}

function requestedDatasetRequireAllTerms(input: unknown): boolean {
  return (
    isRecord(input) && isRecord(input.params) && input.params.dataset_require_all_terms === true
  );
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
      ].slice(0, 16),
    )
    .filter((group) => group.length > 0)
    .slice(0, 4);
}

function requestedSearchText(input: unknown): string {
  if (!isRecord(input) || !isRecord(input.params)) return "";
  for (const key of ["schedule_query", "keyword", "query", "hashtag", "search"]) {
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

function requestedDatasetContextTerms(input: unknown, key: string): string[] {
  if (!isRecord(input) || !isRecord(input.params)) return [];
  const raw = input.params[key];
  if (!Array.isArray(raw)) return [];
  return uniqueTerms(
    raw.filter((term): term is string => typeof term === "string"),
    40,
  );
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

function primaryContentSearchText(value: JsonRecord, depth = 0): string {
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
    "location",
  ]) {
    if (typeof value[key] === "string") {
      fragments.push(value[key].replace(/(?:^|\s)#[\p{L}\p{N}_]+/gu, " "));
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
    "owner",
    "user",
    "card",
    "noteTweet",
    "quotedTweet",
    "retweetedTweet",
  ]) {
    if (isRecord(value[key])) {
      fragments.push(primaryContentSearchText(value[key], depth + 1));
    }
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
  for (const key of ["authorUsername", "ownerUsername", "screenName", "username", "author"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim().toLowerCase().replace(/^@/, "");
    }
  }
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
  for (const key of ["tweet_id", "post_id", "video_id", "article_id", "shortcode", "id"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  for (const key of ["canonical_url", "canonicalUrl", "url", "permalink", "source_url"]) {
    const candidate = value[key];
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    try {
      const url = new URL(candidate.trim());
      url.hash = "";
      for (const parameter of [...url.searchParams.keys()]) {
        if (/^(?:utm_.+|fbclid|gclid|ref|source)$/i.test(parameter)) {
          url.searchParams.delete(parameter);
        }
      }
      return url.toString().replace(/\/$/, "").toLowerCase();
    } catch {
      return candidate.trim().toLowerCase();
    }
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

function directFieldRawText(value: JsonRecord, keys: string[], depth = 0): string {
  const fragments: string[] = [];
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "string") fragments.push(candidate);
    else if (Array.isArray(candidate)) fragments.push(collectText(candidate));
  }
  if (depth < 3) {
    for (const key of ["raw", "post", "video", "tweet", "item", "data", "card", "noteTweet"]) {
      if (isRecord(value[key])) fragments.push(directFieldRawText(value[key], keys, depth + 1));
    }
  }
  return fragments.join(" ");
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

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}

const SOCIAL_METRIC_KEYS = {
  views: [
    "view_count",
    "views",
    "viewsCount",
    "play_count",
    "viewCount",
    "playCount",
    "impressions",
  ],
  likes: [
    "like_count",
    "likes",
    "likes_count",
    "likesCount",
    "likeCount",
    "digg_count",
    "diggCount",
  ],
  comments: [
    "comment_count",
    "comments_count",
    "commentsCount",
    "commentCount",
    "reply_count",
    "replyCount",
  ],
  shares: ["share_count", "sharesCount", "shareCount", "retweet_count", "retweetCount", "shares"],
  quotes: ["quote_count", "quoteCount"],
  saves: [
    "save_count",
    "saves",
    "bookmark_count",
    "bookmarkCount",
    "favorite_count",
    "favoriteCount",
  ],
} as const;

const GENERAL_RANKING_WEIGHTS = {
  relevance: 0.4,
  engagement: 0.25,
  reach: 0.2,
  freshness: 0.1,
  diversity: 0.05,
} as const;

const TWITTER_GENERAL_DIAGNOSTIC_INITIAL_POOL = 50;
const INSTAGRAM_GENERAL_MIN_COMMENTS = 80;

const INSTAGRAM_GENERAL_RANKING_WEIGHTS = {
  relevance: 0.4,
  engagement: 0.27,
  creator: 0.1,
  recency: 0.1,
  confidence: 0.08,
  diversity: 0.05,
} as const;

const SAMPLE_QUALITY_PRIORITY: Record<string, number> = {
  STRONG: 4,
  QUALIFIED: 3,
  WEAK: 2,
  DISCOVERY: 1,
};

type TwitterContentQuality = "Q-A" | "Q-B" | "Q-C" | "Q-D";
type TwitterEngagementStrength = "E-A" | "E-B" | "E-C" | "E-D" | "E-Z" | "UNKNOWN";

const TWITTER_CONTENT_QUALITY_PRIORITY: Record<TwitterContentQuality, number> = {
  "Q-A": 4,
  "Q-B": 3,
  "Q-C": 2,
  "Q-D": 1,
};

const TWITTER_ENGAGEMENT_STRENGTH_PRIORITY: Record<TwitterEngagementStrength, number> = {
  "E-A": 6,
  "E-B": 5,
  "E-C": 4,
  "E-D": 3,
  UNKNOWN: 2,
  "E-Z": 1,
};

const TWITTER_ENGAGEMENT_POLICY = {
  // Relative ranks are unstable below this cohort size, so absolute evidence
  // receives the dominant weight in small-sample mode.
  smallSampleMinimum: 10,
  relativeWeight: 0.35,
  smallSampleRelativeWeight: 0.15,
  absoluteWeight: 0.5,
  smallSampleAbsoluteWeight: 0.7,
  rateWeight: 0.15,
  rateSmoothingViews: 1_000,
  exceptionalPercentile: 80,
  strongPercentile: 60,
  moderatePercentile: 25,
  // These are combined interaction safety floors, not global likes limits.
  // Adaptive robust floors may raise them when the cohort is stronger.
  exceptionalInteractionSafetyFloor: 500,
  strongInteractionSafetyFloor: 100,
  // A weak cohort dominated by zero/near-zero records must not drag the
  // adaptive E-C floor low enough to turn 20-60 interactions into quota filler.
  moderateInteractionSafetyFloor: 100,
  exceptionalReachSafetyFloor: 1_000,
  strongReachSafetyFloor: 500,
  nearZeroInteractionCeiling: 2,
  nearZeroReachCeiling: 100,
} as const;

const TWITTER_PRIMARY_ENGAGEMENT = new Set<TwitterEngagementStrength>(["E-A", "E-B", "E-C"]);

type GeneralSortPreference = "likes" | "comments" | "views" | "shares" | "latest";

type SocialMetricName = keyof typeof SOCIAL_METRIC_KEYS;

function hasNumericMetric(value: JsonRecord, keys: readonly string[], depth = 0): boolean {
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "number" && Number.isFinite(candidate)) return true;
    if (typeof candidate === "bigint") return true;
    if (
      typeof candidate === "string" &&
      candidate.trim() &&
      Number.isFinite(Number(candidate.replace(/[^\d.-]/g, "")))
    ) {
      return true;
    }
  }
  if (depth >= 3) return false;
  return ["stats", "statistics", "raw", "author", "user", "owner"].some(
    (key) => isRecord(value[key]) && hasNumericMetric(value[key], keys, depth + 1),
  );
}

function socialMetricSource(value: JsonRecord, platform: string): JsonRecord {
  if (platform !== "instagram" || !isRecord(value.metadata)) return value;
  let source = value.metadata;
  for (let depth = 0; depth < 2 && isRecord(source.source); depth += 1) {
    source = source.source;
  }
  return source;
}

function socialMetrics(
  value: JsonRecord,
  platform: string,
): Record<SocialMetricName, number> & {
  available: SocialMetricName[];
} {
  const source = socialMetricSource(value, platform);
  const available = (Object.keys(SOCIAL_METRIC_KEYS) as SocialMetricName[]).filter((name) =>
    hasNumericMetric(source, SOCIAL_METRIC_KEYS[name]),
  );
  return {
    views: nestedNumeric(source, [...SOCIAL_METRIC_KEYS.views]),
    likes: nestedNumeric(source, [...SOCIAL_METRIC_KEYS.likes]),
    comments: nestedNumeric(source, [...SOCIAL_METRIC_KEYS.comments]),
    shares: nestedNumeric(source, [...SOCIAL_METRIC_KEYS.shares]),
    quotes: nestedNumeric(source, [...SOCIAL_METRIC_KEYS.quotes]),
    saves: nestedNumeric(source, [...SOCIAL_METRIC_KEYS.saves]),
    available,
  };
}

function platformEvidence(value: JsonRecord, platform: string) {
  const metrics = socialMetrics(value, platform);
  const interactionTotal = metrics.likes + metrics.comments + metrics.shares + metrics.quotes;
  const interactionValue =
    platform === "twitter"
      ? interactionTotal
      : platform === "tiktok"
        ? metrics.likes + metrics.comments * 4 + metrics.shares * 5
        : metrics.likes + metrics.comments * 3 + metrics.shares * 4 + metrics.saves * 3;
  const interactionRate =
    metrics.available.includes("views") && metrics.views > 0
      ? (interactionTotal / metrics.views) * 100
      : null;
  return {
    metrics,
    interactionValue,
    interactionTotal,
    reachValue: metrics.available.includes("views") ? metrics.views : 0,
    interactionRate,
  };
}

function percentileRank(values: number[], current: number): number | null {
  if (values.length === 0) return null;
  const belowOrEqual = values.filter((value) => value <= current).length;
  return Math.round((belowOrEqual / values.length) * 10000) / 100;
}

function numericQuantile(values: number[], percentile: number): number {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  const position = Math.max(0, Math.min(1, percentile)) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower] ?? 0;
  const fraction = position - lower;
  return (sorted[lower] ?? 0) * (1 - fraction) + (sorted[upper] ?? 0) * fraction;
}

function twitterContentQualityClass(score: number): TwitterContentQuality {
  if (score >= 85) return "Q-A";
  if (score >= 70) return "Q-B";
  if (score >= 50) return "Q-C";
  return "Q-D";
}

function twitterSampleConfidence(
  views: number,
  reachValues: number[],
  available: boolean,
): {
  score: number | null;
  quality: "VERY_LOW" | "LOW" | "MEDIUM" | "STRONG" | "VERY_STRONG" | "UNKNOWN";
} {
  if (!available) return { score: null, quality: "UNKNOWN" };
  const lowerBound =
    views < 100 ? 0.1 : views < 500 ? 0.25 : views < 5_000 ? 0.5 : views < 50_000 ? 0.75 : 1;
  const adaptive =
    (percentileRank(
      reachValues.filter((value) => value > 0),
      views,
    ) ?? 0) / 100;
  const score = Math.min(1, lowerBound * 0.75 + adaptive * 0.25);
  return {
    score,
    quality:
      score >= 0.9
        ? "VERY_STRONG"
        : score >= 0.7
          ? "STRONG"
          : score >= 0.45
            ? "MEDIUM"
            : score >= 0.2
              ? "LOW"
              : "VERY_LOW",
  };
}

const PLATFORM_ENGAGEMENT_WEIGHTS: Record<
  "instagram" | "twitter" | "tiktok",
  Partial<Record<SocialMetricName, number>>
> = {
  instagram: { likes: 0.3, comments: 0.28, shares: 0.17, saves: 0.1, views: 0.15 },
  twitter: { likes: 0.35, comments: 0.3, shares: 0.25, quotes: 0.1 },
  tiktok: { likes: 0.35, comments: 0.3, shares: 0.35 },
};

function cohortMetricScore(
  items: JsonRecord[],
  item: JsonRecord,
  platform: string,
  metric: SocialMetricName,
): number | null {
  const currentEvidence = platformEvidence(item, platform);
  if (!currentEvidence.metrics.available.includes(metric)) return null;
  const current = currentEvidence.metrics[metric];
  const values = items.flatMap((candidate) => {
    const evidence = platformEvidence(candidate, platform);
    return evidence.metrics.available.includes(metric) ? [evidence.metrics[metric]] : [];
  });
  if (values.length === 0 || current <= 0) return 0;
  const positive = values.filter((value) => value > 0).map((value) => Math.log1p(value));
  const percentile = percentileRank(positive, Math.log1p(current)) ?? 0;
  return percentile * 0.7 + logScore(current) * 0.3;
}

function cohortEngagementScore(
  items: JsonRecord[],
  item: JsonRecord,
  platform: string,
): { score: number | null; confidence: number; metricScores: JsonRecord } {
  const platformKey = platform === "instagram" || platform === "twitter" ? platform : "tiktok";
  const weights = PLATFORM_ENGAGEMENT_WEIGHTS[platformKey];
  let weightedScore = 0;
  let availableWeight = 0;
  const metricScores: JsonRecord = {};
  for (const [metric, weight] of Object.entries(weights) as Array<[SocialMetricName, number]>) {
    const score = cohortMetricScore(items, item, platform, metric);
    metricScores[metric] = score;
    if (score === null) continue;
    weightedScore += score * weight;
    availableWeight += weight;
  }
  return {
    score: availableWeight > 0 ? weightedScore / availableWeight : null,
    confidence: Math.min(1, availableWeight),
    metricScores,
  };
}

function candidateDateSpanDays(items: JsonRecord[]): number | null {
  const timestamps = items
    .map((item) => contentDate(item)?.getTime())
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (timestamps.length < 2) return null;
  return (Math.max(...timestamps) - Math.min(...timestamps)) / 86_400_000;
}

function dynamicSocialRankingWeights(
  platform: string,
  entityPhrase: string,
  items: JsonRecord[],
  averageMetricConfidence: number,
) {
  const specificKeyword =
    normalizeSearchText(entityPhrase).split(/\s+/).filter(Boolean).length >= 2;
  const narrowWindow = (candidateDateSpanDays(items) ?? Number.POSITIVE_INFINITY) <= 3;
  if (platform === "instagram") {
    let relevance = specificKeyword ? 0.46 : 0.4;
    let engagement = specificKeyword ? 0.24 : 0.3;
    const creator = 0.1;
    const recency = narrowWindow ? 0.03 : 0.1;
    let confidence = 0.08;
    const diversity = 0.05;
    const metricFactor = 0.55 + averageMetricConfidence * 0.45;
    const engagementReduction = engagement * (1 - metricFactor);
    engagement *= metricFactor;
    relevance += engagementReduction * 0.65;
    confidence += engagementReduction * 0.35;
    if (narrowWindow) {
      const released = 0.1 - recency;
      relevance += released * 0.45;
      engagement += released * 0.55;
    }
    const total = relevance + engagement + creator + recency + confidence + diversity;
    return {
      relevance,
      engagement,
      reach: 0,
      creator,
      recency,
      freshness: 0,
      confidence,
      diversity,
      total,
    };
  }

  if (platform !== "twitter") {
    let relevance = specificKeyword ? 0.47 : 0.4;
    let engagement = specificKeyword ? 0.23 : 0.27;
    let reach = specificKeyword ? 0.15 : 0.2;
    const freshness = narrowWindow ? 0.03 : 0.1;
    const diversity = 0.05;
    const metricFactor = 0.55 + averageMetricConfidence * 0.45;
    const metricReduction = (engagement + reach) * (1 - metricFactor);
    engagement *= metricFactor;
    reach *= metricFactor;
    relevance += metricReduction;
    if (narrowWindow) {
      const released = 0.1 - freshness;
      relevance += released * 0.45;
      engagement += released * 0.55;
    }
    const total = relevance + engagement + reach + freshness + diversity;
    return {
      relevance,
      engagement,
      reach,
      creator: 0,
      recency: 0,
      freshness,
      confidence: 0,
      diversity,
      total,
    };
  }

  let relevance = 0.35;
  let engagement = 0.25;
  let reach = 0.15;
  let quality = 0.1;
  let freshness = narrowWindow ? 0.05 : 0.1;
  const diversity = 0.05;
  if (specificKeyword) {
    relevance += 0.03;
    engagement -= 0.02;
    reach -= 0.01;
  }
  const metricFactor = 0.65 + averageMetricConfidence * 0.35;
  const metricReduction = (engagement + reach) * (1 - metricFactor);
  engagement *= metricFactor;
  reach *= metricFactor;
  const stableWeight = relevance + quality + freshness;
  relevance += metricReduction * (relevance / stableWeight);
  quality += metricReduction * (quality / stableWeight);
  freshness += metricReduction * (freshness / stableWeight);
  if (narrowWindow) {
    const released = 0.05;
    relevance += released * 0.5;
    quality += released * 0.5;
  }
  const total = relevance + engagement + reach + quality + freshness + diversity;
  return {
    relevance,
    engagement,
    reach,
    creator: 0,
    recency: 0,
    freshness,
    confidence: quality,
    diversity,
    total,
  };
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
  if (value.entity_match_type === "raw_identity_exact") {
    const bodyWithoutTags = normalizeSearchText(
      rawCaption.replace(/https?:\/\/\S+/gi, " ").replace(/(?:^|\s)[#@]\S+/g, " "),
    );
    const matchedEntity = normalizeSearchText(String(value.matched_entity ?? ""));
    const hasIdentityToken = matchedEntity
      .split(/\s+/)
      .filter((token) => token.length >= 4)
      .some((token) => bodyWithoutTags.includes(token));
    if (
      matchedEntity &&
      !bodyWithoutTags.includes(matchedEntity) &&
      !compactSearchText(bodyWithoutTags).includes(compactSearchText(matchedEntity)) &&
      !hasIdentityToken
    ) {
      score -= 45;
    }
  }
  if (
    platform === "instagram" &&
    /\b(?:selamat (?:pagi|siang|sore|malam)|semoga (?:sehat|sukses)|inspirasi|motivasi diri)\b/i.test(
      rawCaption,
    )
  ) {
    score -= 20;
  }
  const normalizedWords = normalizeSearchText(rawCaption).split(/\s+/).filter(Boolean);
  const uniqueWords = new Set(normalizedWords);
  if (normalizedWords.length >= 12 && uniqueWords.size / normalizedWords.length < 0.45) score -= 20;
  if (platform === "tiktok") {
    const raw = isRecord(value.raw) ? value.raw : value;
    if (raw.reposted === true || raw.is_repost === true || raw.watermark_repost === true)
      score -= 25;
    const resolution = nestedNumeric(value, ["height", "video_height", "width", "video_width"]);
    if (resolution > 0 && resolution < 360) score -= 15;
  }
  return Math.max(0, Math.min(100, score));
}

function twitterContentQuality(value: JsonRecord): {
  score: number;
  substantive: boolean;
} {
  const rawText = directFieldRawText(value, [
    "caption",
    "description",
    "text",
    "full_text",
    "rawContent",
    "content",
  ]);
  const normalizedText = normalizeSearchText(
    rawText.replace(/https?:\/\/\S+/gi, " ").replace(/(?:^|\s)[#@][\p{L}\p{N}_]+/gu, " "),
  );
  const words = normalizedText.split(/\s+/).filter(Boolean);
  const uniqueRatio = words.length > 0 ? new Set(words).size / words.length : 0;
  const contentScore =
    words.length >= 12
      ? 100
      : words.length >= 8
        ? 90
        : words.length >= 5
          ? 75
          : words.length >= 3
            ? 50
            : words.length === 2
              ? 30
              : words.length === 1
                ? 10
                : 0;
  const baseQuality = socialQualityScore(value, "twitter");
  const repetitionPenalty = words.length >= 6 && uniqueRatio < 0.45 ? 20 : 0;
  const score = Math.max(
    0,
    Math.min(100, contentScore * 0.75 + baseQuality * 0.25 - repetitionPenalty),
  );
  return {
    score,
    substantive: words.length >= 5 || (isVerifiedAuthor(value) && words.length >= 3),
  };
}

function passesTwitterQualityGate(value: JsonRecord): boolean {
  const quality = twitterContentQuality(value);
  return quality.substantive && quality.score >= 50;
}

function passesTwitterSelectionGate(value: JsonRecord): boolean {
  return (
    TWITTER_PRIMARY_ENGAGEMENT.has(
      String(value.engagement_strength ?? "UNKNOWN") as TwitterEngagementStrength,
    ) && value.content_quality !== "Q-D"
  );
}

function passesInstagramSelectionGate(value: JsonRecord): boolean {
  const evidence = platformEvidence(value, "instagram");
  const topLevelCommentsAvailable = hasNumericMetric(value, SOCIAL_METRIC_KEYS.comments);
  if (!evidence.metrics.available.includes("comments") && !topLevelCommentsAvailable) return false;
  return (
    Math.max(evidence.metrics.comments, nestedNumeric(value, [...SOCIAL_METRIC_KEYS.comments])) >=
    INSTAGRAM_GENERAL_MIN_COMMENTS
  );
}

function platformEngagementScore(value: JsonRecord, platform: string): number {
  return logScore(platformEvidence(value, platform).interactionValue);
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
  const upstreamInstagramRelevance =
    platform === "instagram" && value.ranking_strategy === "instagram_general_search_v4"
      ? Number(value.relevance_score ?? 0)
      : 0;
  const dynamicRelevance =
    value.entity_match_accepted === true
      ? Math.max(
          nestedNumeric(value, ["entity_matching_score"]),
          nestedNumeric(value, ["caption_relevance_score"]),
          nestedNumeric(value, ["semantic_context_score"]),
        )
      : 0;
  const relevance = Math.max(
    lexicalRelevance,
    dynamicRelevance,
    Number.isFinite(upstreamInstagramRelevance) ? upstreamInstagramRelevance : 0,
  );
  const evidence = platformEvidence(value, platform);
  const engagement = platformEngagementScore(value, platform);
  const reach = logScore(evidence.reachValue);
  const freshness = freshnessScore(value);
  const quality =
    platform === "twitter"
      ? twitterContentQuality(value).score
      : socialQualityScore(value, platform);
  const authorQuality = isVerifiedAuthor(value)
    ? 95
    : Math.min(
        85,
        45 +
          Math.log10(
            nestedNumeric(
              platform === "instagram" ? socialMetricSource(value, platform) : value,
              platform === "instagram"
                ? ["follower_count", "followers_count", "followerCount", "followersCount"]
                : ["followers_count", "followersCount"],
            ) + 1,
          ) *
            8,
      );
  const velocity = platform === "tiktok" ? velocityScore(value) : 0;
  const conversationQuality = platform === "twitter" ? conversationQualityScore(value) : 0;
  const engagementMetricNames = ["views", "likes", "comments", "shares", "saves"];
  const engagementMetricCount = evidence.metrics.available.filter((metric) =>
    engagementMetricNames.includes(metric),
  ).length;
  const engagementConfidence = engagementMetricCount / engagementMetricNames.length;
  const engagementUnknown = engagementMetricCount === 0;
  const qualityConfidence = quality * 0.75 + engagementConfidence * 100 * 0.25;
  // The shared base score deliberately keeps relevance dominant. Cohort-level
  // quality and creator diversity are added after all candidates are known.
  const finalScore =
    platform === "instagram"
      ? relevance * INSTAGRAM_GENERAL_RANKING_WEIGHTS.relevance +
        engagement * INSTAGRAM_GENERAL_RANKING_WEIGHTS.engagement +
        authorQuality * INSTAGRAM_GENERAL_RANKING_WEIGHTS.creator +
        freshness * INSTAGRAM_GENERAL_RANKING_WEIGHTS.recency +
        qualityConfidence * INSTAGRAM_GENERAL_RANKING_WEIGHTS.confidence +
        100 * INSTAGRAM_GENERAL_RANKING_WEIGHTS.diversity
      : relevance * GENERAL_RANKING_WEIGHTS.relevance +
        engagement * GENERAL_RANKING_WEIGHTS.engagement +
        reach * GENERAL_RANKING_WEIGHTS.reach +
        freshness * GENERAL_RANKING_WEIGHTS.freshness +
        100 * GENERAL_RANKING_WEIGHTS.diversity;
  const rounded = (number: number) => Math.round(number * 100) / 100;
  return {
    ...value,
    relevance_score: rounded(relevance),
    engagement_score: rounded(engagement),
    reach_score: rounded(reach),
    freshness_score: rounded(freshness),
    quality_score: rounded(quality),
    ...(platform === "tiktok" ? { velocity_score: rounded(velocity) } : {}),
    ...(platform === "twitter" ? { conversation_quality_score: rounded(conversationQuality) } : {}),
    author_quality_score: rounded(authorQuality),
    ...(platform === "instagram"
      ? {
          creator_score: rounded(authorQuality),
          recency_score: rounded(freshness),
          quality_confidence: rounded(qualityConfidence),
          engagement_unknown: engagementUnknown,
          engagement_confidence: rounded(engagementConfidence),
          engagement_metrics_known: Object.fromEntries(
            engagementMetricNames.map((name) => [
              name,
              evidence.metrics.available.includes(name as SocialMetricName),
            ]),
          ),
        }
      : {}),
    interaction_rate: evidence.interactionRate === null ? null : rounded(evidence.interactionRate),
    available_metrics: evidence.metrics.available,
    evidence_value: rounded(Math.max(evidence.interactionValue, evidence.reachValue)),
    final_score: rounded(finalScore),
    intelligence_score: rounded(finalScore),
    ranking_strategy:
      platform === "instagram"
        ? "instagram_general_search_v4"
        : platform === "twitter"
          ? "twitter_general_search_v4"
          : `${platform}_general_search_v3`,
  };
}

function newsRankingScores(value: JsonRecord, entityPhrase: string): JsonRecord {
  const lexicalRelevance = platformRelevanceScore(value, "news", entityPhrase);
  const resolverRelevance =
    value.entity_match_accepted === true
      ? Math.max(
          nestedNumeric(value, ["entity_matching_score"]),
          nestedNumeric(value, ["caption_relevance_score"]),
          nestedNumeric(value, ["semantic_context_score"]),
        )
      : 0;
  const relevance = Math.max(lexicalRelevance, resolverRelevance);
  const title = directFieldText(value, ["title", "headline", "name"]);
  const summary = directFieldText(value, ["summary", "snippet", "description", "excerpt"]);
  const body = directFieldText(value, ["content", "full_text", "rawContent", "article_body"]);
  const headlineQuality = title.length >= 18 && title.length <= 220 ? 100 : title ? 65 : 20;
  const contentQuality = Math.min(
    100,
    (title ? 35 : 0) +
      (summary.length >= 40 ? 25 : summary ? 12 : 0) +
      (body.length >= 200 ? 40 : body ? 20 : 0),
  );
  const sourceQuality = authorityScore(value);
  const freshness = freshnessScore(value);
  const finalScore =
    relevance * 0.5 +
    sourceQuality * 0.2 +
    headlineQuality * 0.1 +
    contentQuality * 0.1 +
    freshness * 0.1;
  const sampleQuality =
    relevance >= 90 && sourceQuality >= 95 && contentQuality >= 60
      ? "STRONG"
      : relevance >= primaryRelevanceThreshold(entityPhrase) && sourceQuality >= 95
        ? "QUALIFIED"
        : "WEAK";
  const rounded = (number: number) => Math.round(number * 100) / 100;
  return {
    ...value,
    relevance_score: rounded(relevance),
    source_quality_score: rounded(sourceQuality),
    headline_quality_score: rounded(headlineQuality),
    article_completeness_score: rounded(contentQuality),
    freshness_score: rounded(freshness),
    sample_quality: sampleQuality,
    final_score: rounded(finalScore),
    intelligence_score: rounded(finalScore),
    ranking_strategy: "news_general_search_v1",
  };
}

function classifySocialCandidateCohort(
  items: JsonRecord[],
  platform: string,
  entityPhrase: string,
): JsonRecord[] {
  const relevanceThreshold = primaryRelevanceThreshold(entityPhrase);
  const relevant = items.filter((item) => Number(item.relevance_score ?? 0) >= relevanceThreshold);
  const evidenceValues = relevant
    .filter((item) => platformEvidence(item, platform).metrics.available.length > 0)
    .map((item) => Number(item.evidence_value ?? 0));
  const cohortEngagement = new Map<
    JsonRecord,
    { score: number | null; confidence: number; metricScores: JsonRecord }
  >();
  for (const item of relevant) {
    cohortEngagement.set(item, cohortEngagementScore(relevant, item, platform));
  }
  const twitterQualityEligible =
    platform === "twitter" ? relevant.filter((item) => passesTwitterQualityGate(item)) : [];
  const twitterInteractionValues = twitterQualityEligible.flatMap((item) => {
    const interaction = platformEvidence(item, platform).interactionValue;
    return interaction > 0 ? [interaction] : [];
  });
  const twitterReachValues = twitterQualityEligible.flatMap((item) => {
    const evidence = platformEvidence(item, platform);
    return evidence.metrics.available.includes("views") && evidence.reachValue > 0
      ? [evidence.reachValue]
      : [];
  });
  const twitterSmallSampleMode =
    platform === "twitter" &&
    twitterQualityEligible.length < TWITTER_ENGAGEMENT_POLICY.smallSampleMinimum;
  const medianInteraction = numericQuantile(twitterInteractionValues, 0.5);
  const twitterInteractionFloors = {
    exceptional: Math.max(
      TWITTER_ENGAGEMENT_POLICY.exceptionalInteractionSafetyFloor,
      Math.min(
        numericQuantile(twitterInteractionValues, 0.75),
        Math.max(medianInteraction, medianInteraction * 1.5),
      ),
    ),
    strong: Math.max(
      TWITTER_ENGAGEMENT_POLICY.strongInteractionSafetyFloor,
      Math.min(numericQuantile(twitterInteractionValues, 0.5), medianInteraction * 0.6),
    ),
    moderate: Math.max(
      TWITTER_ENGAGEMENT_POLICY.moderateInteractionSafetyFloor,
      Math.min(numericQuantile(twitterInteractionValues, 0.4), medianInteraction * 0.15),
    ),
  };
  const medianReach = numericQuantile(twitterReachValues, 0.5);
  const twitterRatePriorViews = Math.max(
    TWITTER_ENGAGEMENT_POLICY.rateSmoothingViews,
    medianReach * 0.25,
  );
  const twitterRatePriorInteraction = Math.max(1, medianInteraction * 0.1);
  const twitterReachFloors = {
    exceptional: Math.max(
      TWITTER_ENGAGEMENT_POLICY.exceptionalReachSafetyFloor,
      Math.min(numericQuantile(twitterReachValues, 0.75), medianReach * 0.5),
    ),
    strong: Math.max(
      TWITTER_ENGAGEMENT_POLICY.strongReachSafetyFloor,
      Math.min(numericQuantile(twitterReachValues, 0.5), medianReach * 0.25),
    ),
  };
  const averageMetricConfidence =
    relevant.length > 0
      ? [...cohortEngagement.values()].reduce((total, value) => total + value.confidence, 0) /
        relevant.length
      : 0;
  const dynamicWeights = dynamicSocialRankingWeights(
    platform,
    entityPhrase,
    relevant,
    averageMetricConfidence,
  );
  const creatorFrequency = new Map<string, number>();
  for (const item of relevant) {
    const creator = authorUsername(item) || `unknown:${contentIdentity(item)}`;
    creatorFrequency.set(creator, (creatorFrequency.get(creator) ?? 0) + 1);
  }
  const sampleConfidence =
    relevant.length >= 30 ? "HIGH" : relevant.length >= 10 ? "MEDIUM" : "LOW";
  return items.map((item) => {
    const relevance = Number(item.relevance_score ?? 0);
    const evidence = Number(item.evidence_value ?? 0);
    const normalizedEngagement = cohortEngagement.get(item) ?? {
      score: null,
      confidence: 0,
      metricScores: {},
    };
    const engagementUnknown = normalizedEngagement.score === null;
    const percentile =
      relevance >= relevanceThreshold && !engagementUnknown
        ? platform === "twitter"
          ? percentileRank(
              twitterInteractionValues,
              platformEvidence(item, platform).interactionValue,
            )
          : platform === "instagram" && evidenceValues.length < 10
            ? null
            : percentileRank(evidenceValues, evidence)
        : null;
    const creator = authorUsername(item) || `unknown:${contentIdentity(item)}`;
    const creatorOccurrences = creatorFrequency.get(creator) ?? 1;
    const diversity = Math.max(20, 100 / Math.sqrt(creatorOccurrences));
    let engagement = normalizedEngagement.score ?? 50;
    const reach = cohortMetricScore(relevant, item, platform, "views") ?? 50;
    const freshness = Number(item.freshness_score ?? 0);
    const creatorScore = Number(item.creator_score ?? item.author_quality_score ?? 0);
    const quality = Number(item.quality_score ?? 0);
    const confidence = quality * 0.7 + normalizedEngagement.confidence * 100 * 0.3;
    let twitterContentQuality: TwitterContentQuality | undefined;
    let twitterEngagementStrength: TwitterEngagementStrength | undefined;
    let twitterInteractionScore: number | undefined;
    let twitterEngagementConfidence: number | undefined;
    let twitterEngagementConfidenceClass: "HIGH" | "MEDIUM" | "LOW" | "UNKNOWN" | undefined;
    let twitterInteraction: number | null | undefined;
    let twitterEngagementRate: number | null | undefined;
    let twitterSmoothedEngagementRate: number | null | undefined;
    let twitterSampleConfidenceScore: number | null | undefined;
    let twitterSampleQuality:
      "VERY_LOW" | "LOW" | "MEDIUM" | "STRONG" | "VERY_STRONG" | "UNKNOWN" | undefined;
    if (platform === "twitter") {
      const twitterEvidence = platformEvidence(item, platform);
      const interactionMetricNames: SocialMetricName[] = ["likes", "comments", "shares", "quotes"];
      const availableInteractionMetrics = interactionMetricNames.filter((metric) =>
        twitterEvidence.metrics.available.includes(metric),
      );
      const interactionCount = availableInteractionMetrics.reduce(
        (total, metric) => total + twitterEvidence.metrics[metric],
        0,
      );
      twitterInteraction = availableInteractionMetrics.length > 0 ? interactionCount : null;
      const metricAvailabilityCount = [
        ...interactionMetricNames,
        "views" as SocialMetricName,
      ].filter((metric) => twitterEvidence.metrics.available.includes(metric)).length;
      twitterEngagementConfidence = metricAvailabilityCount / 5;
      twitterEngagementConfidenceClass =
        metricAvailabilityCount === 0
          ? "UNKNOWN"
          : metricAvailabilityCount >= 4
            ? "HIGH"
            : metricAvailabilityCount >= 2
              ? "MEDIUM"
              : "LOW";
      twitterContentQuality = twitterContentQualityClass(quality);
      twitterInteractionScore = logScore(twitterEvidence.interactionValue);
      const viewsAvailable = twitterEvidence.metrics.available.includes("views");
      const sampleConfidence = twitterSampleConfidence(
        twitterEvidence.reachValue,
        twitterReachValues,
        viewsAvailable,
      );
      twitterSampleConfidenceScore = sampleConfidence.score;
      twitterSampleQuality = sampleConfidence.quality;
      twitterEngagementRate =
        viewsAvailable && twitterEvidence.reachValue > 0
          ? twitterEvidence.interactionValue / twitterEvidence.reachValue
          : null;
      twitterSmoothedEngagementRate = viewsAvailable
        ? (twitterEvidence.interactionValue + twitterRatePriorInteraction) /
          (twitterEvidence.reachValue + twitterRatePriorViews)
        : null;
      const rateScore =
        twitterSmoothedEngagementRate === null
          ? 0
          : logScore(twitterSmoothedEngagementRate * 1_000) * (twitterSampleConfidenceScore ?? 0);
      const relativeWeight = twitterSmallSampleMode
        ? TWITTER_ENGAGEMENT_POLICY.smallSampleRelativeWeight
        : TWITTER_ENGAGEMENT_POLICY.relativeWeight;
      const absoluteWeight = twitterSmallSampleMode
        ? TWITTER_ENGAGEMENT_POLICY.smallSampleAbsoluteWeight
        : TWITTER_ENGAGEMENT_POLICY.absoluteWeight;
      const availableRateWeight = twitterEvidence.metrics.available.includes("views")
        ? TWITTER_ENGAGEMENT_POLICY.rateWeight
        : 0;
      const combinedWeight = absoluteWeight + relativeWeight + availableRateWeight;
      engagement =
        combinedWeight > 0
          ? (twitterInteractionScore * absoluteWeight +
              (normalizedEngagement.score ?? 0) * relativeWeight +
              rateScore * availableRateWeight) /
            combinedWeight
          : 0;
      if (availableInteractionMetrics.length === 0) {
        twitterEngagementStrength = "UNKNOWN";
      } else if (
        interactionCount <= TWITTER_ENGAGEMENT_POLICY.nearZeroInteractionCeiling &&
        (!twitterEvidence.metrics.available.includes("views") ||
          twitterEvidence.reachValue <= TWITTER_ENGAGEMENT_POLICY.nearZeroReachCeiling)
      ) {
        twitterEngagementStrength = "E-Z";
      } else if (
        twitterEvidence.interactionValue >=
          Math.max(
            twitterInteractionFloors.exceptional,
            twitterSmallSampleMode
              ? TWITTER_ENGAGEMENT_POLICY.exceptionalInteractionSafetyFloor * 2.5
              : 0,
          ) &&
        (percentile ?? 0) >= TWITTER_ENGAGEMENT_POLICY.exceptionalPercentile &&
        (!twitterEvidence.metrics.available.includes("views") ||
          twitterEvidence.reachValue >= twitterReachFloors.exceptional ||
          twitterEvidence.interactionValue >= twitterInteractionFloors.exceptional * 2)
      ) {
        twitterEngagementStrength = "E-A";
      } else if (
        twitterEvidence.interactionValue >= twitterInteractionFloors.strong &&
        (percentile ?? 0) >= TWITTER_ENGAGEMENT_POLICY.strongPercentile &&
        (!twitterEvidence.metrics.available.includes("views") ||
          twitterEvidence.reachValue >= twitterReachFloors.strong ||
          twitterEvidence.interactionValue >= twitterInteractionFloors.exceptional)
      ) {
        twitterEngagementStrength = "E-B";
      } else if (
        twitterEvidence.interactionValue >= twitterInteractionFloors.moderate &&
        ((percentile ?? 0) >= TWITTER_ENGAGEMENT_POLICY.moderatePercentile ||
          twitterEvidence.interactionValue >= twitterInteractionFloors.strong)
      ) {
        twitterEngagementStrength = "E-C";
      } else {
        twitterEngagementStrength = "E-D";
      }
    }
    const lowEngagementPenalty =
      platform !== "instagram" || engagementUnknown
        ? 0
        : evidence <= 0
          ? 5
          : percentile !== null && percentile <= 20
            ? ((20 - percentile) / 20) * 8
            : 0;
    const lowQualityPenalty = quality < 70 ? (70 - quality) * 0.8 : 0;
    const uncertaintyPenalty = platform === "twitter" ? 0 : engagementUnknown ? 8 : 0;
    const finalScore =
      platform === "instagram"
        ? (relevance * dynamicWeights.relevance +
            engagement * dynamicWeights.engagement +
            creatorScore * dynamicWeights.creator +
            freshness * dynamicWeights.recency +
            confidence * dynamicWeights.confidence +
            diversity * dynamicWeights.diversity) /
            dynamicWeights.total -
          lowEngagementPenalty -
          lowQualityPenalty -
          uncertaintyPenalty
        : platform === "twitter"
          ? (() => {
              const metrics = platformEvidence(item, platform).metrics;
              const weightedSignals = [
                [relevance, dynamicWeights.relevance, true],
                [engagement, dynamicWeights.engagement, !engagementUnknown],
                [reach, dynamicWeights.reach, metrics.available.includes("views")],
                [quality, dynamicWeights.confidence, true],
                [freshness, dynamicWeights.freshness, contentDate(item) !== null],
                [diversity, dynamicWeights.diversity, true],
              ] as const;
              const availableSignals = weightedSignals.filter(([, , available]) => available);
              const availableWeight = availableSignals.reduce(
                (total, [, weight]) => total + weight,
                0,
              );
              const weightedScore = availableSignals.reduce(
                (total, [signal, weight]) => total + signal * weight,
                0,
              );
              return (
                (availableWeight > 0 ? weightedScore / availableWeight : 0) - lowQualityPenalty
              );
            })()
          : (relevance * dynamicWeights.relevance +
              engagement *
                (0.75 + normalizedEngagement.confidence * 0.25) *
                dynamicWeights.engagement +
              reach * dynamicWeights.reach +
              freshness * dynamicWeights.freshness +
              diversity * dynamicWeights.diversity) /
              dynamicWeights.total -
            lowQualityPenalty -
            uncertaintyPenalty;
    let sampleQuality = "DISCOVERY";
    let qualityTier: "HIGH" | "MEDIUM" | "LOW" | "UNKNOWN" | undefined;
    if (platform === "instagram") {
      qualityTier = engagementUnknown
        ? "UNKNOWN"
        : evidence <= 0
          ? "LOW"
          : percentile === null
            ? relevance >= 85 && Math.max(engagement, reach) >= 70 && confidence >= 70
              ? "HIGH"
              : relevance >= 80 && confidence >= 50
                ? "MEDIUM"
                : "LOW"
            : relevance >= 85 && percentile >= 75 && confidence >= 70
              ? "HIGH"
              : relevance >= 75 && percentile >= 25 && confidence >= 50
                ? "MEDIUM"
                : "LOW";
      sampleQuality =
        qualityTier === "HIGH"
          ? "STRONG"
          : qualityTier === "MEDIUM"
            ? "QUALIFIED"
            : qualityTier === "LOW"
              ? "WEAK"
              : "DISCOVERY";
    } else if (platform === "twitter" && relevance >= relevanceThreshold) {
      if (
        twitterContentQuality === "Q-D" ||
        twitterEngagementStrength === "E-Z" ||
        twitterEngagementStrength === "UNKNOWN"
      ) {
        sampleQuality = "DISCOVERY";
      } else if (
        twitterEngagementStrength === "E-A" &&
        (twitterContentQuality === "Q-A" || twitterContentQuality === "Q-B")
      ) {
        sampleQuality = "STRONG";
      } else if (
        (twitterEngagementStrength === "E-B" &&
          (twitterContentQuality === "Q-A" || twitterContentQuality === "Q-B")) ||
        (twitterEngagementStrength === "E-A" && twitterContentQuality === "Q-C")
      ) {
        sampleQuality = "QUALIFIED";
      } else {
        sampleQuality = "WEAK";
      }
    } else if (relevance >= relevanceThreshold) {
      if (relevant.length < 10) {
        sampleQuality =
          evidence <= 0
            ? "DISCOVERY"
            : relevance >= 80 && Math.max(engagement, reach) >= 70
              ? "STRONG"
              : "QUALIFIED";
      } else if ((percentile ?? 0) >= 75 && relevance >= 80) {
        sampleQuality = "STRONG";
      } else if ((percentile ?? 0) >= 25) {
        sampleQuality = "QUALIFIED";
      } else {
        sampleQuality = "WEAK";
      }
    }
    const selectionReason = [
      relevance >= 90 ? "exact_or_ordered_entity_match" : "contextually_relevant",
      contentDate(item) ? "date_verified" : "date_unverified",
      engagementUnknown
        ? "engagement_unknown"
        : evidence > 0
          ? "engagement_evidence_available"
          : "engagement_known_zero",
      creatorOccurrences > 3 ? "creator_diversity_applied" : "creator_diversity_preserved",
    ];
    return {
      ...item,
      engagement_percentile: percentile,
      engagement_score: Math.round(engagement * 100) / 100,
      ...(platform === "twitter"
        ? {
            content_quality: twitterContentQuality,
            engagement_strength: twitterEngagementStrength,
            engagement_confidence: Math.round((twitterEngagementConfidence ?? 0) * 10_000) / 100,
            engagement_confidence_class: twitterEngagementConfidenceClass,
            interaction_score: Math.round((twitterInteractionScore ?? 0) * 100) / 100,
            small_sample_mode: twitterSmallSampleMode,
            engagement_absolute_floors: {
              interaction_a: Math.round(twitterInteractionFloors.exceptional * 100) / 100,
              interaction_b: Math.round(twitterInteractionFloors.strong * 100) / 100,
              interaction_c: Math.round(twitterInteractionFloors.moderate * 100) / 100,
              reach_a: Math.round(twitterReachFloors.exceptional * 100) / 100,
              reach_b: Math.round(twitterReachFloors.strong * 100) / 100,
            },
            engagement: {
              interaction: twitterInteraction ?? null,
              engagementRate:
                twitterEngagementRate === null || twitterEngagementRate === undefined
                  ? null
                  : rounded(twitterEngagementRate),
              smoothedEngagementRate:
                twitterSmoothedEngagementRate === null ||
                twitterSmoothedEngagementRate === undefined
                  ? null
                  : rounded(twitterSmoothedEngagementRate),
              sampleConfidence:
                twitterSampleConfidenceScore === null || twitterSampleConfidenceScore === undefined
                  ? null
                  : rounded(twitterSampleConfidenceScore * 100),
            },
          }
        : {}),
      reach_score: Math.round(reach * 100) / 100,
      ...(platform === "twitter"
        ? {}
        : {
            engagement_confidence: Math.round(normalizedEngagement.confidence * 10_000) / 100,
          }),
      engagement_metric_scores: normalizedEngagement.metricScores,
      relevance_class:
        relevance >= Math.max(85, relevanceThreshold + 10)
          ? "HIGH"
          : relevance >= relevanceThreshold
            ? "MEDIUM"
            : "LOW",
      engagement_class:
        platform === "twitter"
          ? twitterEngagementStrength === "E-A"
            ? "HIGH"
            : twitterEngagementStrength === "E-B" || twitterEngagementStrength === "E-C"
              ? "MEDIUM"
              : twitterEngagementStrength === "UNKNOWN"
                ? "UNKNOWN"
                : "LOW"
          : engagementUnknown
            ? "UNKNOWN"
            : evidence <= 0
              ? "LOW"
              : percentile === null
                ? "UNAVAILABLE"
                : percentile >= 75
                  ? "HIGH"
                  : percentile >= 25
                    ? "MEDIUM"
                    : "LOW",
      sample_quality: sampleQuality,
      ...(qualityTier ? { quality_tier: qualityTier } : {}),
      sample_confidence: sampleConfidence,
      diversity_score: Math.round(diversity * 100) / 100,
      ranking_weights: Object.fromEntries(
        Object.entries(dynamicWeights)
          .filter(([key]) => key !== "total")
          .map(([key, value]) => [key, Math.round((value / dynamicWeights.total) * 10_000) / 100]),
      ),
      ...(platform === "instagram"
        ? {
            diversity_adjustment:
              Math.round(((diversity * dynamicWeights.diversity) / dynamicWeights.total) * 100) /
              100,
            low_engagement_penalty: Math.round(lowEngagementPenalty * 100) / 100,
          }
        : {}),
      low_quality_penalty: Math.round(lowQualityPenalty * 100) / 100,
      metric_uncertainty_penalty: uncertaintyPenalty,
      final_score: Math.round(finalScore * 100) / 100,
      intelligence_score: Math.round(finalScore * 100) / 100,
      ...(platform === "twitter"
        ? {
            ranking: {
              tier: twitterEngagementStrength,
              relevanceClass:
                relevance >= Math.max(85, relevanceThreshold + 10) ? "HIGH" : "MEDIUM",
              relevanceScore: rounded(relevance),
              contentQualityScore: rounded(quality),
              engagementStrengthScore: rounded(engagement),
              reachScore: rounded(reach),
              freshnessScore: rounded(freshness),
              creatorDiversityPenalty: 0,
              temporalDiversityPenalty: 0,
              finalScore: rounded(finalScore),
              selectionScore: rounded(finalScore),
              sampleQuality: twitterSampleQuality ?? "UNKNOWN",
            },
          }
        : {}),
      selection_reason: selectionReason,
      ranking_strategy:
        platform === "instagram"
          ? "instagram_general_search_v4"
          : platform === "twitter"
            ? "twitter_general_search_v4"
            : `${platform}_general_search_v3`,
    };
  });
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
  if (
    "article_id" in sample ||
    "headline" in sample ||
    "published_at" in sample ||
    "publisher" in sample
  ) {
    return "news";
  }
  return "";
}

function primaryRelevanceThreshold(entityPhrase: string): number {
  const tokens = normalizeSearchText(entityPhrase).split(/\s+/).filter(Boolean);
  return tokens.length >= 2 ? 80 : 70;
}

function passesGeneralRelevance(item: JsonRecord, entityPhrase: string): boolean {
  if (Number(item.relevance_score ?? 0) < primaryRelevanceThreshold(entityPhrase)) return false;
  const platform = typeof item.platform === "string" ? item.platform.toLowerCase() : "";
  if (platform !== "instagram" && platform !== "twitter") return true;

  const phrase = normalizeSearchText(entityPhrase.replace(/^[#@]/, ""));
  const resolvedPhrase = normalizeSearchText(String(item.matched_entity ?? ""));
  const acceptedPhrases = [...new Set([phrase, resolvedPhrase].filter(Boolean))];
  const primaryText = directFieldRawText(item, [
    "caption",
    "description",
    "text",
    "full_text",
    "rawContent",
    "content",
    "conversation_context",
    "conversationContext",
    "thread_context",
    "threadContext",
  ]);
  const bodyWithoutTags = normalizeSearchText(
    primaryText.replace(/https?:\/\/\S+/gi, " ").replace(/(?:^|\s)[#@][\p{L}\p{N}_]+/gu, " "),
  );
  const primaryEvidence = acceptedPhrases.some((candidate) => {
    const tokens = candidate.split(/\s+/).filter(Boolean);
    return (
      bodyWithoutTags.includes(candidate) ||
      compactSearchText(bodyWithoutTags).includes(compactSearchText(candidate)) ||
      tokenCoverage(bodyWithoutTags, tokens) === 1
    );
  });
  if (primaryEvidence) return true;

  // A username, mention, or generic hashtag is discovery evidence, not proof
  // that the post discusses the entity. Only explicit high semantic context can
  // rescue a candidate whose primary content does not contain an accepted
  // resolver phrase.
  return item.entity_match_accepted === true && Number(item.semantic_context_score ?? 0) >= 80;
}

function generalPreferenceValue(item: JsonRecord, preference: GeneralSortPreference): number {
  if (preference === "latest") return contentDate(item)?.getTime() ?? 0;
  const keys: Record<Exclude<GeneralSortPreference, "latest">, string[]> = {
    likes: ["like_count", "likes", "likes_count", "likeCount"],
    comments: ["comment_count", "comments_count", "commentCount", "reply_count", "replyCount"],
    views: ["view_count", "views", "play_count", "viewCount", "playCount"],
    shares: ["share_count", "shares", "shareCount", "retweet_count", "retweetCount"],
  };
  return nestedNumeric(item, keys[preference]);
}

function compareGeneralCandidates(
  left: JsonRecord,
  right: JsonRecord,
  preferences: GeneralSortPreference[] = [],
): number {
  const leftPlatform = String(left.platform ?? "").toLowerCase();
  const rightPlatform = String(right.platform ?? "").toLowerCase();
  const relevanceClassPriority: Record<string, number> = { HIGH: 2, MEDIUM: 1 };
  const relevanceClassDifference =
    (relevanceClassPriority[String(right.relevance_class ?? "")] ?? 0) -
    (relevanceClassPriority[String(left.relevance_class ?? "")] ?? 0);
  if (relevanceClassDifference !== 0) return relevanceClassDifference;
  if (leftPlatform === "twitter" && rightPlatform === "twitter") {
    const engagementDifference =
      (TWITTER_ENGAGEMENT_STRENGTH_PRIORITY[
        String(right.engagement_strength ?? "UNKNOWN") as TwitterEngagementStrength
      ] ?? 0) -
      (TWITTER_ENGAGEMENT_STRENGTH_PRIORITY[
        String(left.engagement_strength ?? "UNKNOWN") as TwitterEngagementStrength
      ] ?? 0);
    if (engagementDifference !== 0) return engagementDifference;
    const finalScoreDifference = Number(right.final_score ?? 0) - Number(left.final_score ?? 0);
    if (finalScoreDifference !== 0) return finalScoreDifference;
    const engagementScoreDifference =
      Number(right.engagement_score ?? 0) - Number(left.engagement_score ?? 0);
    if (engagementScoreDifference !== 0) return engagementScoreDifference;
    const interactionDifference =
      platformEvidence(right, "twitter").interactionValue -
      platformEvidence(left, "twitter").interactionValue;
    if (interactionDifference !== 0) return interactionDifference;
    const reachDifference =
      platformEvidence(right, "twitter").reachValue - platformEvidence(left, "twitter").reachValue;
    if (reachDifference !== 0) return reachDifference;
    const contentQualityDifference =
      (TWITTER_CONTENT_QUALITY_PRIORITY[
        String(right.content_quality ?? "Q-D") as TwitterContentQuality
      ] ?? 0) -
      (TWITTER_CONTENT_QUALITY_PRIORITY[
        String(left.content_quality ?? "Q-D") as TwitterContentQuality
      ] ?? 0);
    if (contentQualityDifference !== 0) return contentQualityDifference;
    const qualityScoreDifference =
      Number(right.quality_score ?? 0) - Number(left.quality_score ?? 0);
    if (qualityScoreDifference !== 0) return qualityScoreDifference;
    const dateDifference =
      (contentDate(right)?.getTime() ?? 0) - (contentDate(left)?.getTime() ?? 0);
    if (dateDifference !== 0) return dateDifference;
    return contentIdentity(left).localeCompare(contentIdentity(right));
  }
  for (const preference of preferences) {
    const difference =
      generalPreferenceValue(right, preference) - generalPreferenceValue(left, preference);
    if (difference !== 0) return difference;
  }
  const relevanceDifference =
    Number(right.relevance_score ?? 0) - Number(left.relevance_score ?? 0);
  if (Math.abs(relevanceDifference) >= 10) return relevanceDifference;
  const qualityDifference =
    (SAMPLE_QUALITY_PRIORITY[String(right.sample_quality ?? "")] ?? 0) -
    (SAMPLE_QUALITY_PRIORITY[String(left.sample_quality ?? "")] ?? 0);
  if (qualityDifference !== 0) return qualityDifference;
  const matchPriorityDifference =
    Number(right.entity_match_priority ?? 0) - Number(left.entity_match_priority ?? 0);
  if (matchPriorityDifference !== 0) return matchPriorityDifference;
  if (relevanceDifference !== 0) return relevanceDifference;
  const scoreDifference = Number(right.final_score ?? 0) - Number(left.final_score ?? 0);
  if (scoreDifference !== 0) return scoreDifference;
  return (contentDate(right)?.getTime() ?? 0) - (contentDate(left)?.getTime() ?? 0);
}

function selectWithCreatorDiversity(items: JsonRecord[], target: number): JsonRecord[] {
  const wanted = Math.max(1, Math.trunc(target));
  const selected: JsonRecord[] = [];
  const remaining = [...items];
  const creatorCounts = new Map<string, number>();
  const dayCounts = new Map<string, number>();
  const hourCounts = new Map<string, number>();
  const twitterDates = items.flatMap((item) => {
    if (String(item.platform ?? "").toLowerCase() !== "twitter") return [];
    const date = contentDate(item);
    return date ? [date.getTime()] : [];
  });
  const twitterHasMultiDayCandidates =
    twitterDates.length >= 2 && Math.max(...twitterDates) - Math.min(...twitterDates) >= 86_400_000;
  while (selected.length < wanted && remaining.length > 0) {
    let bestIndex = -1;
    let bestAdjustedScore = Number.NEGATIVE_INFINITY;
    let bestPenalty = 0;
    let bestCreatorPenalty = 0;
    let bestTemporalPenalty = 0;
    const leading = remaining[0]!;
    const leadingPlatform =
      typeof leading.platform === "string" ? leading.platform.toLowerCase() : "";
    const leadingCreator = `${leadingPlatform}:${authorUsername(leading) || contentIdentity(leading)}`;
    const leadingRelevanceClass = String(leading.relevance_class ?? "");
    const leadingEngagementStrength = String(leading.engagement_strength ?? "");
    const candidateIndexes =
      !twitterHasMultiDayCandidates && (creatorCounts.get(leadingCreator) ?? 0) === 0
        ? [0]
        : remaining.flatMap((candidate, index) =>
            String(candidate.relevance_class ?? "") === leadingRelevanceClass &&
            (leadingPlatform !== "twitter" ||
              (TWITTER_PRIMARY_ENGAGEMENT.has(
                String(candidate.engagement_strength ?? "UNKNOWN") as TwitterEngagementStrength,
              ) &&
                TWITTER_PRIMARY_ENGAGEMENT.has(
                  leadingEngagementStrength as TwitterEngagementStrength,
                )))
              ? [index]
              : [],
          );
    for (const index of candidateIndexes) {
      const item = remaining[index]!;
      const platform = typeof item.platform === "string" ? item.platform.toLowerCase() : "";
      const creator = `${platform}:${authorUsername(item) || contentIdentity(item)}`;
      const count = creatorCounts.get(creator) ?? 0;
      if (platform === "twitter" && count > 0) {
        const bestAlternative = items
          .filter((candidate) => {
            const candidatePlatform = String(candidate.platform ?? "").toLowerCase();
            const candidateCreator = `${candidatePlatform}:${authorUsername(candidate) || contentIdentity(candidate)}`;
            return (
              candidatePlatform === "twitter" &&
              candidateCreator !== creator &&
              TWITTER_PRIMARY_ENGAGEMENT.has(
                String(candidate.engagement_strength ?? "UNKNOWN") as TwitterEngagementStrength,
              )
            );
          })
          .sort((left, right) => Number(right.final_score ?? 0) - Number(left.final_score ?? 0))[0];
        if (
          bestAlternative &&
          Number(item.final_score ?? 0) < Number(bestAlternative.final_score ?? 0) + 10
        ) {
          continue;
        }
      }
      const projectedShare = (count + 1) / (selected.length + 1);
      const diversityPenalty =
        count === 0
          ? 0
          : Math.min(35, Math.pow(count, 1.5) * 10 + Math.max(0, projectedShare - 0.45) * 20);
      const date = contentDate(item);
      const dayKey = date?.toISOString().slice(0, 10) ?? "";
      const hourKey = date?.toISOString().slice(0, 13) ?? "";
      const temporalPenalty =
        platform === "twitter" && twitterHasMultiDayCandidates && date
          ? Math.min(12, (dayCounts.get(dayKey) ?? 0) * 1.5 + (hourCounts.get(hourKey) ?? 0) * 2.5)
          : 0;
      const qualityBonus =
        platform === "twitter"
          ? (TWITTER_CONTENT_QUALITY_PRIORITY[
              String(item.content_quality ?? "Q-D") as TwitterContentQuality
            ] ?? 0) * 5
          : (SAMPLE_QUALITY_PRIORITY[String(item.sample_quality ?? "")] ?? 0) * 10;
      const engagementTierBonus =
        platform === "twitter"
          ? (TWITTER_ENGAGEMENT_STRENGTH_PRIORITY[
              String(item.engagement_strength ?? "UNKNOWN") as TwitterEngagementStrength
            ] ?? 0) * 6
          : 0;
      const matchBonus = Math.min(12, Number(item.entity_match_priority ?? 0) * 2);
      const conversationBonus = Number(item.conversation_quality_score ?? 0) * 0.08;
      const adjustedScore =
        Number(item.final_score ?? 0) +
        engagementTierBonus +
        qualityBonus +
        matchBonus +
        conversationBonus -
        diversityPenalty -
        temporalPenalty;
      if (adjustedScore > bestAdjustedScore) {
        bestIndex = index;
        bestAdjustedScore = adjustedScore;
        bestPenalty = diversityPenalty + temporalPenalty;
        bestCreatorPenalty = diversityPenalty;
        bestTemporalPenalty = temporalPenalty;
      }
    }
    if (bestIndex < 0) break;
    const chosenBeforeRemoval = remaining[bestIndex];
    const chosenPlatform = String(chosenBeforeRemoval?.platform ?? "").toLowerCase();
    const chosenCreator = chosenBeforeRemoval
      ? `${chosenPlatform}:${authorUsername(chosenBeforeRemoval) || contentIdentity(chosenBeforeRemoval)}`
      : "";
    const chosenCreatorCount = creatorCounts.get(chosenCreator) ?? 0;
    const alternative = chosenBeforeRemoval
      ? items.find((candidate) => {
          if (candidate === chosenBeforeRemoval) return false;
          const candidatePlatform = String(candidate.platform ?? "").toLowerCase();
          const candidateCreator = `${candidatePlatform}:${authorUsername(candidate) || contentIdentity(candidate)}`;
          return (
            candidateCreator !== chosenCreator &&
            String(candidate.relevance_class ?? "") ===
              String(chosenBeforeRemoval.relevance_class ?? "") &&
            (chosenPlatform !== "twitter" ||
              (TWITTER_PRIMARY_ENGAGEMENT.has(
                String(candidate.engagement_strength ?? "UNKNOWN") as TwitterEngagementStrength,
              ) &&
                TWITTER_PRIMARY_ENGAGEMENT.has(
                  String(
                    chosenBeforeRemoval.engagement_strength ?? "UNKNOWN",
                  ) as TwitterEngagementStrength,
                )))
          );
        })
      : undefined;
    const creatorDiversityException =
      chosenPlatform === "twitter" &&
      chosenCreatorCount > 0 &&
      alternative !== undefined &&
      Number(chosenBeforeRemoval?.final_score ?? 0) >= Number(alternative.final_score ?? 0) + 10;
    const [item] = remaining.splice(bestIndex, 1);
    if (!item) break;
    const platform = typeof item.platform === "string" ? item.platform.toLowerCase() : "";
    const creator = `${platform}:${authorUsername(item) || contentIdentity(item)}`;
    const count = creatorCounts.get(creator) ?? 0;
    creatorCounts.set(creator, count + 1);
    const selectedDate = contentDate(item);
    if (platform === "twitter" && selectedDate) {
      const dayKey = selectedDate.toISOString().slice(0, 10);
      const hourKey = selectedDate.toISOString().slice(0, 13);
      dayCounts.set(dayKey, (dayCounts.get(dayKey) ?? 0) + 1);
      hourCounts.set(hourKey, (hourCounts.get(hourKey) ?? 0) + 1);
    }
    selected.push({
      ...item,
      diversity_penalty: Math.round(bestPenalty * 100) / 100,
      creator_diversity_penalty: rounded(bestCreatorPenalty),
      temporal_diversity_penalty: rounded(bestTemporalPenalty),
      creator_diversity_exception: creatorDiversityException,
      ...(creatorDiversityException
        ? {
            creator_diversity_exception_reason:
              "second post materially outperformed alternative candidates",
          }
        : {}),
      selection_score: Math.round(bestAdjustedScore * 100) / 100,
      ...(isRecord(item.ranking)
        ? {
            ranking: {
              ...item.ranking,
              creatorDiversityPenalty: rounded(bestCreatorPenalty),
              temporalDiversityPenalty: rounded(bestTemporalPenalty),
              selectionScore: rounded(bestAdjustedScore),
            },
          }
        : {}),
    });
  }
  return selected;
}

export interface GeneralSearchRankingDiagnostics {
  requestedLimit: number;
  initialPoolSize: number;
  candidatePoolSize: number;
  normalizedCandidateCount: number;
  relevantCandidateCount: number;
  qualifiedCandidateCount: number;
  preferredCandidateCount: number;
  validCandidateCount: number;
  rejectedIrrelevantCount: number;
  rejectedDuplicateCount: number;
  rejectedOfficialMediaCount: number;
  rejectedDateCount: number;
  rejectedLowQualityCount: number;
  rejectedLowEngagementCount: number;
  rejectedZeroEngagementCount: number;
  rejectedCreatorDiversityCount: number;
  relevancePassCount: number;
  qualityPassCount: number;
  zeroEngagementRemovedFromDisplayCount: number;
  zeroEngagementCandidateCount: number;
  tierACount: number;
  tierBCount: number;
  tierCCount: number;
  tierDCount: number;
  qualityACount: number;
  qualityBCount: number;
  qualityCCount: number;
  qualityDCount: number;
  engagementACount: number;
  engagementBCount: number;
  engagementCCount: number;
  engagementDCount: number;
  engagementZCount: number;
  engagementUnknownCount: number;
  smallSampleMode: boolean;
  engagementCoverage: number;
  currentCutoffScore: number | null;
  bestCandidateScore: number | null;
  expandedPoolSize: number;
  expansionRounds: number;
  finalSelectedCount: number;
  selectionShortfall: number;
  shortfallReason: string | null;
  relaxationStage: "strict" | "moderate" | "stopped";
  relaxationLog: Array<{
    stage: "strict" | "moderate" | "stopped";
    previousThreshold: string | null;
    newThreshold: string | null;
    reason: string;
    addedCandidates: number;
  }>;
}

export interface GeneralSearchRankingOptions {
  selectionPolicy?: "quality" | "inclusive";
}

export function rankGeneralSearchCandidatesWithDiagnostics<T extends Record<string, unknown>>(
  items: T[],
  entityPhrase: string,
  target = items.length,
  sortPreferences: GeneralSortPreference[] = [],
  options: GeneralSearchRankingOptions = {},
): { items: Array<T & JsonRecord>; diagnostics: GeneralSearchRankingDiagnostics } {
  const inclusiveSelection = options.selectionPolicy === "inclusive";
  const generalPlatforms = ["instagram", "tiktok", "twitter", "news"];
  const inputIdentities = new Set<string>();
  const inputFingerprints = new Set<string>();
  let preliminaryTwitterDuplicateCount = 0;
  const deduplicatedInput = items.filter((item) => {
    if (String(item.platform ?? "").toLowerCase() !== "twitter") return true;
    const identity = contentIdentity(item);
    const fingerprint = contentFingerprint(item);
    if (inputIdentities.has(identity) || (fingerprint && inputFingerprints.has(fingerprint))) {
      preliminaryTwitterDuplicateCount += 1;
      return false;
    }
    inputIdentities.add(identity);
    if (fingerprint) inputFingerprints.add(fingerprint);
    return true;
  });
  // General mode is a superset of relevant public and publisher content.
  // Publisher identity is a Schedule ranking signal, not a corpus exclusion.
  const mediaFilteredInput = deduplicatedInput;
  const rejectedOfficialMediaCount = 0;
  const evidenceAccepted = generalPlatforms.flatMap(
    (platform) =>
      resolveEvidenceQuery(
        entityPhrase,
        mediaFilteredInput.filter((item) => String(item.platform ?? "").toLowerCase() === platform),
      ).accepted,
  );
  const nonSocialInput = mediaFilteredInput.filter(
    (item) => !generalPlatforms.includes(String(item.platform ?? "").toLowerCase()),
  );
  const scored = [...evidenceAccepted, ...nonSocialInput].map((item) => {
    const platform = typeof item.platform === "string" ? item.platform.toLowerCase() : "";
    if (["instagram", "tiktok", "twitter"].includes(platform)) {
      return platformRankingScores(item, platform, entityPhrase);
    }
    return platform === "news" ? newsRankingScores(item, entityPhrase) : { ...item };
  });
  const enriched = ["instagram", "tiktok", "twitter"].flatMap((platform) =>
    classifySocialCandidateCohort(
      scored.filter((item) => String(item.platform ?? "").toLowerCase() === platform),
      platform,
      entityPhrase,
    ),
  );
  const news = scored.filter((item) => String(item.platform ?? "").toLowerCase() === "news");
  const passthrough = scored.filter(
    (item) => !generalPlatforms.includes(String(item.platform ?? "").toLowerCase()),
  );
  const candidates = [...enriched, ...news, ...passthrough];
  const identities = new Set<string>();
  const fingerprints = new Set<string>();
  let rejectedIrrelevantCount =
    mediaFilteredInput.length - evidenceAccepted.length - nonSocialInput.length;
  let rejectedDuplicateCount = preliminaryTwitterDuplicateCount;
  let rejectedLowQualityCount = 0;
  let relevancePassCount = 0;
  let qualityPassCount = 0;
  const unique = candidates.filter((item) => {
    const platform = typeof item.platform === "string" ? item.platform.toLowerCase() : "";
    if (!generalPlatforms.includes(platform)) return true;
    if (
      !inclusiveSelection &&
      platform === "twitter" &&
      (isTwitterRetweet(item) || isTwitterQuoteOrReply(item))
    ) {
      rejectedLowQualityCount += 1;
      return false;
    }
    // resolveEvidenceQuery already requires query evidence, including exact
    // compact hashtags such as #karhutlariau. The quality policy applies an
    // additional semantic gate; inclusive Schedule mode must not discard that
    // valid evidence merely because the caption is short or hashtag-only.
    if (!inclusiveSelection && !passesGeneralRelevance(item, entityPhrase)) {
      rejectedIrrelevantCount += 1;
      return false;
    }
    relevancePassCount += 1;
    const twitterQualified = platform !== "twitter" || passesTwitterQualityGate(item);
    const qualityQualified = twitterQualified && Number(item.quality_score ?? 100) >= 30;
    if (!inclusiveSelection && !qualityQualified) {
      rejectedLowQualityCount += 1;
      return false;
    }
    if (qualityQualified) qualityPassCount += 1;
    const identity = contentIdentity(item);
    const fingerprint = contentFingerprint(item);
    if (identities.has(identity) || (fingerprint && fingerprints.has(fingerprint))) {
      rejectedDuplicateCount += 1;
      return false;
    }
    identities.add(identity);
    if (fingerprint) fingerprints.add(fingerprint);
    return true;
  });
  const wanted = Math.max(1, Math.trunc(target));
  const verifiedZeroEngagement = (item: JsonRecord) => {
    const platform = String(item.platform ?? "").toLowerCase();
    if (platform !== "instagram" && platform !== "twitter" && platform !== "tiktok") return false;
    const metrics = platformEvidence(item, platform).metrics;
    return (
      metrics.available.length > 0 && metrics.available.every((metric) => metrics[metric] === 0)
    );
  };
  const strongerCandidates = unique.filter((item) => {
    const platform = String(item.platform ?? "").toLowerCase();
    if (platform === "twitter") return passesTwitterSelectionGate(item);
    if (platform === "instagram") return passesInstagramSelectionGate(item);
    return !verifiedZeroEngagement(item);
  });
  // The requested target is always a ceiling. Quality mode may stop below it;
  // inclusive Schedule mode keeps every relevant unique candidate up to it.
  const selectionPool = inclusiveSelection ? unique : strongerCandidates;
  const zeroEngagementRemovedFromDisplayCount = unique.length - selectionPool.length;
  const sorted = selectionPool.sort((left, right) =>
    compareGeneralCandidates(left, right, sortPreferences),
  );
  const selected = (
    inclusiveSelection ? sorted.slice(0, wanted) : selectWithCreatorDiversity(sorted, target)
  ) as Array<T & JsonRecord>;
  const bestCandidateScore =
    sorted.length > 0 ? Math.max(...sorted.map((item) => Number(item.final_score ?? 0))) : null;
  const currentCutoffScore =
    sorted.length > 0
      ? Number(sorted[Math.min(wanted, sorted.length) - 1]?.final_score ?? 0)
      : null;
  const engagementABCount = unique.filter(
    (item) => item.engagement_strength === "E-A" || item.engagement_strength === "E-B",
  ).length;
  const strictCandidateCount = selectionPool.filter(
    (item) => item.engagement_strength === "E-A" || item.engagement_strength === "E-B",
  ).length;
  const moderateCandidateCount = selectionPool.filter(
    (item) => item.engagement_strength === "E-C",
  ).length;
  const strictAdded = Math.min(wanted, strictCandidateCount);
  const moderateAdded = Math.min(Math.max(0, wanted - strictAdded), moderateCandidateCount);
  const selectionShortfall = Math.max(0, wanted - selected.length);
  const rejectedCreatorDiversityCount = inclusiveSelection
    ? 0
    : Math.max(0, Math.min(wanted, selectionPool.length) - selected.length);
  const relaxationLog: GeneralSearchRankingDiagnostics["relaxationLog"] = inclusiveSelection
    ? [
        {
          stage: "strict",
          previousThreshold: null,
          newThreshold: "RELEVANCE+DEDUP",
          reason: "inclusive schedule selection; engagement is ranking-only",
          addedCandidates: selected.length,
        },
        ...(selectionShortfall > 0
          ? [
              {
                stage: "stopped" as const,
                previousThreshold: "RELEVANCE+DEDUP",
                newThreshold: null,
                reason: "source exhausted after relevance and deduplication",
                addedCandidates: 0,
              },
            ]
          : []),
      ]
    : [
        {
          stage: "strict",
          previousThreshold: null,
          newThreshold: "E-A/E-B",
          reason: "initial strong-engagement qualification",
          addedCandidates: strictAdded,
        },
        ...(moderateAdded > 0
          ? [
              {
                stage: "moderate" as const,
                previousThreshold: "E-A/E-B",
                newThreshold: "E-C",
                reason: "requested limit not reached by strong candidates",
                addedCandidates: moderateAdded,
              },
            ]
          : []),
        ...(selectionShortfall > 0
          ? [
              {
                stage: "stopped" as const,
                previousThreshold: moderateAdded > 0 ? "E-C" : "E-A/E-B",
                newThreshold: null,
                reason: "remaining candidates did not meet minimum engagement/quality threshold",
                addedCandidates: 0,
              },
            ]
          : []),
      ];
  return {
    items: selected,
    diagnostics: {
      requestedLimit: Math.max(1, Math.trunc(target)),
      initialPoolSize: Math.min(
        items.length,
        Math.max(
          0,
          ...items.map((item) => Math.trunc(Number(item.asre_initial_pool_size ?? 0)) || 0),
        ) ||
          (items.length > 0 &&
          items.every((item) => String(item.platform ?? "").toLowerCase() === "twitter")
            ? Math.min(TWITTER_GENERAL_DIAGNOSTIC_INITIAL_POOL, items.length)
            : items.length),
      ),
      candidatePoolSize: items.length,
      normalizedCandidateCount: candidates.length,
      relevantCandidateCount: relevancePassCount,
      qualifiedCandidateCount: selectionPool.length,
      preferredCandidateCount: strongerCandidates.length,
      validCandidateCount: unique.length,
      rejectedIrrelevantCount: Math.max(0, rejectedIrrelevantCount),
      rejectedDuplicateCount,
      rejectedOfficialMediaCount,
      rejectedDateCount: 0,
      rejectedLowQualityCount,
      rejectedLowEngagementCount: inclusiveSelection
        ? 0
        : unique.filter((item) => {
            const platform = String(item.platform ?? "").toLowerCase();
            if (platform === "twitter") {
              return item.engagement_strength === "E-D" || item.engagement_strength === "UNKNOWN";
            }
            if (platform === "instagram") return !passesInstagramSelectionGate(item);
            return verifiedZeroEngagement(item);
          }).length,
      rejectedZeroEngagementCount: inclusiveSelection
        ? 0
        : unique.filter((item) => item.engagement_strength === "E-Z").length,
      rejectedCreatorDiversityCount,
      relevancePassCount,
      qualityPassCount,
      zeroEngagementRemovedFromDisplayCount,
      zeroEngagementCandidateCount: unique.filter(verifiedZeroEngagement).length,
      tierACount: unique.filter(
        (item) =>
          String(item.platform ?? "").toLowerCase() === "twitter" &&
          item.sample_quality === "STRONG",
      ).length,
      tierBCount: unique.filter(
        (item) =>
          String(item.platform ?? "").toLowerCase() === "twitter" &&
          item.sample_quality === "QUALIFIED",
      ).length,
      tierCCount: unique.filter(
        (item) =>
          String(item.platform ?? "").toLowerCase() === "twitter" && item.sample_quality === "WEAK",
      ).length,
      tierDCount: unique.filter(
        (item) =>
          String(item.platform ?? "").toLowerCase() === "twitter" &&
          item.sample_quality === "DISCOVERY",
      ).length,
      qualityACount: unique.filter((item) => item.content_quality === "Q-A").length,
      qualityBCount: unique.filter((item) => item.content_quality === "Q-B").length,
      qualityCCount: unique.filter((item) => item.content_quality === "Q-C").length,
      qualityDCount: unique.filter((item) => item.content_quality === "Q-D").length,
      engagementACount: unique.filter((item) => item.engagement_strength === "E-A").length,
      engagementBCount: unique.filter((item) => item.engagement_strength === "E-B").length,
      engagementCCount: unique.filter((item) => item.engagement_strength === "E-C").length,
      engagementDCount: unique.filter((item) => item.engagement_strength === "E-D").length,
      engagementZCount: unique.filter((item) => item.engagement_strength === "E-Z").length,
      engagementUnknownCount: unique.filter((item) => item.engagement_strength === "UNKNOWN")
        .length,
      smallSampleMode:
        unique.filter((item) => String(item.platform ?? "").toLowerCase() === "twitter").length >
          0 &&
        unique.filter((item) => String(item.platform ?? "").toLowerCase() === "twitter").length <
          TWITTER_ENGAGEMENT_POLICY.smallSampleMinimum,
      engagementCoverage: Math.round(Math.min(1, engagementABCount / wanted) * 10_000) / 10_000,
      currentCutoffScore,
      bestCandidateScore,
      expandedPoolSize: items.length,
      expansionRounds: Math.max(
        1,
        ...items.map((item) => Math.trunc(Number(item.asre_candidate_pool_round ?? 1)) || 1),
        items.length > 0 &&
          items.every((item) => String(item.platform ?? "").toLowerCase() === "twitter")
          ? Math.min(4, Math.ceil(items.length / TWITTER_GENERAL_DIAGNOSTIC_INITIAL_POOL))
          : 1,
      ),
      finalSelectedCount: selected.length,
      selectionShortfall,
      shortfallReason:
        selectionShortfall > 0
          ? inclusiveSelection
            ? "source exhausted after relevance and deduplication"
            : rejectedCreatorDiversityCount > 0
              ? "remaining candidates did not meet creator diversity or minimum engagement/quality threshold"
              : "candidate did not meet minimum engagement/quality threshold"
          : null,
      relaxationStage:
        selectionShortfall > 0
          ? "stopped"
          : inclusiveSelection
            ? "strict"
            : moderateAdded > 0
              ? "moderate"
              : "strict",
      relaxationLog,
    },
  };
}

export function rankGeneralSearchCandidates<T extends Record<string, unknown>>(
  items: T[],
  entityPhrase: string,
  target = items.length,
  sortPreferences: GeneralSortPreference[] = [],
  options: GeneralSearchRankingOptions = {},
): Array<T & JsonRecord> {
  return rankGeneralSearchCandidatesWithDiagnostics(
    items,
    entityPhrase,
    target,
    sortPreferences,
    options,
  ).items;
}

function matchesSelectedOfficialSource(value: JsonRecord, allowed: Set<string>): boolean {
  if (allowed.size === 0) return PRIORITY_MEDIA_ACCOUNTS.has(authorUsername(value));
  const username = authorUsername(value);
  if (username && allowed.has(username)) return true;
  for (const source of [value, value.raw, value.article]) {
    if (!isRecord(source)) continue;
    // News RSS feeds commonly keep the canonical article behind a
    // news.google.com redirect and expose the real publisher only in these
    // fields. Match that publisher evidence against the configured official
    // domains/aliases before inspecting the URL.
    for (const key of ["source", "publisher", "source_name", "publication", "author_name"]) {
      const candidate = source[key];
      if (typeof candidate !== "string" || !candidate.trim()) continue;
      const normalized = candidate
        .trim()
        .toLowerCase()
        .replace(/^@|^www\./g, "");
      const compact = normalized.replace(/[^a-z0-9]/g, "");
      const alias = PRIORITY_MEDIA_SOURCE_ALIASES.get(compact);
      if (allowed.has(normalized) || allowed.has(compact) || (alias && allowed.has(alias))) {
        return true;
      }
      if (
        [...allowed].some(
          (entry) =>
            entry.includes(".") && (normalized === entry || normalized.endsWith(`.${entry}`)),
        )
      ) {
        return true;
      }
    }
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
  finalTarget: number | null = null,
  inclusiveSelection = false,
  depth = 0,
): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      const score = preferPriorityMedia ? engagementScore : commentEngagementScore;
      const useGeneralPlatformRanking =
        preferPriorityMedia &&
        ((["instagram", "tiktok", "twitter"].includes(platform) &&
          !mediaOnly &&
          (relevanceMode === "broad" || platform === "instagram")) ||
          (platform === "news" && mediaOnly && relevanceMode === "broad"));
      const scored = value
        .filter(looksLikeContent)
        .filter(
          (item) =>
            !(excludeRetweets && (isTwitterRetweet(item) || isTwitterQuoteOrReply(item))) &&
            (useGeneralPlatformRanking || passesMinimumEngagement(item)) &&
            passesLanguage(item, language),
        )
        .map((item) =>
          preferPriorityMedia
            ? useGeneralPlatformRanking
              ? platform === "news"
                ? newsRankingScores(item, entityPhrase)
                : platformRankingScores(item, platform, entityPhrase)
              : withRankingScores(item, groups)
            : item,
        );
      const cohortScored =
        useGeneralPlatformRanking && platform !== "news"
          ? classifySocialCandidateCohort(scored, platform, entityPhrase)
          : scored;
      const accepted = cohortScored.filter(
        (item) => !useGeneralPlatformRanking || passesGeneralRelevance(item, entityPhrase),
      );
      // Schedule collection keeps provider order. Ranking belongs to the
      // Dataset Center/report selection layer, not the Twitter scrape itself.
      const sorted = inclusiveSelection
        ? accepted
        : accepted.sort((left, right) => {
            if (!preferPriorityMedia) return score(right) - score(left);
            if (useGeneralPlatformRanking) return compareGeneralCandidates(left, right);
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
      if (!useGeneralPlatformRanking) return selected;
      const qualifiedSelection =
        platform === "twitter" && relevanceMode === "broad" && !inclusiveSelection
          ? selected.filter(passesTwitterSelectionGate)
          : selected;
      return inclusiveSelection
        ? qualifiedSelection.slice(0, finalTarget ?? qualifiedSelection.length)
        : selectWithCreatorDiversity(qualifiedSelection, finalTarget ?? qualifiedSelection.length);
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
        finalTarget,
        inclusiveSelection,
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
        finalTarget,
        inclusiveSelection,
        depth + 1,
      );
      if (Array.isArray(ranked[key]))
        updateCollectionCounts(ranked, primaryItems(ranked[key]).length);
    }
  }
  return ranked;
}

function filterDatasetCandidates(
  value: unknown,
  excludeRetweets: boolean,
  mediaOnly: boolean,
  allowedOfficialSources: Set<string>,
  language: string,
  depth = 0,
): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      const identities = new Set<string>();
      const fingerprints = new Set<string>();
      return value.filter((item) => {
        if (!looksLikeContent(item)) return false;
        if (excludeRetweets && (isTwitterRetweet(item) || isTwitterQuoteOrReply(item)))
          return false;
        if (mediaOnly && !matchesSelectedOfficialSource(item, allowedOfficialSources)) return false;
        if (!passesLanguage(item, language)) return false;
        const identity = contentIdentity(item);
        const fingerprint = contentFingerprint(item);
        if (identities.has(identity) || (fingerprint && fingerprints.has(fingerprint)))
          return false;
        identities.add(identity);
        if (fingerprint) fingerprints.add(fingerprint);
        return true;
      });
    }
    return value.map((item) =>
      filterDatasetCandidates(
        item,
        excludeRetweets,
        mediaOnly,
        allowedOfficialSources,
        language,
        depth + 1,
      ),
    );
  }
  if (!isRecord(value)) return value;
  const filtered: JsonRecord = { ...value };
  for (const key of [...COLLECTION_KEYS, ...ENVELOPE_KEYS]) {
    if (value[key] === undefined) continue;
    filtered[key] = filterDatasetCandidates(
      value[key],
      excludeRetweets,
      mediaOnly,
      allowedOfficialSources,
      language,
      depth + 1,
    );
    if (Array.isArray(filtered[key])) {
      updateCollectionCounts(filtered, primaryItems(filtered[key]).length);
    }
  }
  return filtered;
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

function filterDatasetByRequiredTerms(
  value: unknown,
  groups: string[][],
  excludedTerms: string[],
  contextTerms: string[],
  conflictingContextTerms: string[],
  depth = 0,
): unknown {
  if (depth > 8 || groups.length === 0) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      return value.filter((item) => {
        if (!looksLikeContent(item)) return false;
        const searchable = contentSearchText(item);
        const primary = primaryContentSearchText(item);
        const hasConflictingContext = termsPresent(searchable, conflictingContextTerms);
        const hasPrimaryContext = termsPresent(primary, contextTerms);
        return (
          groups.every((group) => termsPresent(searchable, group)) &&
          excludedTerms.every((term) => !searchable.includes(term)) &&
          (!hasConflictingContext || contextTerms.length === 0 || hasPrimaryContext)
        );
      });
    }
    return value.map((item) =>
      filterDatasetByRequiredTerms(
        item,
        groups,
        excludedTerms,
        contextTerms,
        conflictingContextTerms,
        depth + 1,
      ),
    );
  }
  if (!isRecord(value)) return value;
  const filtered: JsonRecord = { ...value };
  for (const key of COLLECTION_KEYS) {
    if (!Array.isArray(value[key])) continue;
    filtered[key] = filterDatasetByRequiredTerms(
      value[key],
      groups,
      excludedTerms,
      contextTerms,
      conflictingContextTerms,
      depth + 1,
    );
    updateCollectionCounts(filtered, primaryItems(filtered[key]).length);
  }
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) {
      filtered[key] = filterDatasetByRequiredTerms(
        value[key],
        groups,
        excludedTerms,
        contextTerms,
        conflictingContextTerms,
        depth + 1,
      );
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
          const upstreamV4 = item.ranking_strategy === "instagram_general_search_v4";
          const upstreamRelevance = Number(item.relevance_score ?? 0);
          const upstreamAccepted =
            upstreamV4 &&
            Number.isFinite(upstreamRelevance) &&
            upstreamRelevance >= primaryRelevanceThreshold(profile.primaryPhrase);
          const upstreamEngagement = Number(item.engagement_score);
          const upstreamFinal = Number(item.final_score);
          const upstreamIntelligence = Number(item.intelligence_score);
          return {
            ...item,
            dynamic_entity_matching: true,
            entity_type: profile.entityType,
            entity_match_type: score.matchType,
            matched_entity_tokens: score.matchedTokenCount,
            entity_matching_score: score.entityMatching,
            semantic_context_score: score.semanticContext,
            caption_relevance_score: score.captionRelevance,
            engagement_score:
              upstreamV4 && Number.isFinite(upstreamEngagement)
                ? upstreamEngagement
                : score.engagement,
            final_score:
              upstreamV4 && Number.isFinite(upstreamFinal) ? upstreamFinal : score.finalScore,
            intelligence_score:
              upstreamV4 && Number.isFinite(upstreamIntelligence)
                ? upstreamIntelligence
                : score.finalScore,
            entity_match_accepted: score.accepted || upstreamAccepted,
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

function filterByEvidenceQuery(value: unknown, rawQuery: string, depth = 0): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      return resolveEvidenceQuery(rawQuery, value.filter(looksLikeContent)).accepted;
    }
    return value.map((item) => filterByEvidenceQuery(item, rawQuery, depth + 1));
  }
  if (!isRecord(value)) return value;
  const filtered: JsonRecord = { ...value };
  for (const key of COLLECTION_KEYS) {
    if (!Array.isArray(value[key])) continue;
    filtered[key] = filterByEvidenceQuery(value[key], rawQuery, depth + 1);
    updateCollectionCounts(filtered, primaryItems(filtered[key]).length);
  }
  for (const key of ENVELOPE_KEYS) {
    if (value[key] !== undefined) {
      filtered[key] = filterByEvidenceQuery(value[key], rawQuery, depth + 1);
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
  const datasetContextTerms = requestedDatasetContextTerms(input, "dataset_context_terms");
  const datasetConflictingContextTerms = requestedDatasetContextTerms(
    input,
    "dataset_conflicting_context_terms",
  );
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
  const searchText = requestedSearchText(input);
  const evidenceResolutionEnabled =
    relevanceMode === "broad" &&
    ((!mediaOnly && ["instagram", "tiktok", "twitter"].includes(platform)) ||
      (mediaOnly && platform === "news")) &&
    ["keyword_search", "hashtag_search", "twitter_search_tweets"].includes(actor);
  const dynamicEntityProfile =
    !evidenceResolutionEnabled &&
    platform === "instagram" &&
    actor === "keyword_search" &&
    !mediaOnly
      ? buildDynamicEntityProfile(searchText)
      : null;
  const officialSources = requestedOfficialSources(input);
  const preserveUnfiltered = requestedPreserveUnfiltered(input);
  const datasetRequireAllTerms = requestedDatasetRequireAllTerms(input);
  // Scheduler dataset collection already supplies explicit semantic groups and
  // requires every group to match. Running the generic entity resolver again
  // can misclassify Boolean topic phrases (for example, "RUU AND perampasan
  // AND aset") as a named entity and discard otherwise valid source records.
  const evidenceResolutionApplied = evidenceResolutionEnabled && !datasetRequireAllTerms;
  const entityPhrase = requestedEntityPhrase(input);
  const language = requestedLanguage(input);
  const policy =
    datasetRequireAllTerms && requiredTermGroups.length > 0
      ? {
          minimumGroupMatches: requiredTermGroups.length,
          anchorRequired: true,
          mandatoryGroupIndexes: requiredTermGroups.map((_, index) => index),
        }
      : relevancePolicy(requiredTermGroups, relevanceMode);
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
  const relevanceFiltered = datasetRequireAllTerms
    ? filterDatasetByRequiredTerms(
        dateFiltered,
        requiredTermGroups,
        excludedTerms,
        datasetContextTerms,
        datasetConflictingContextTerms,
      )
    : preserveUnfiltered && requiredTermGroups.length > 0
      ? filterByRelevance(dateFiltered, requiredTermGroups, excludedTerms, policy)
      : preserveUnfiltered
        ? dateFiltered
        : dynamicEntityProfile !== null
          ? dateFiltered
          : requiredTermGroups.length > 0 || excludedTerms.length > 0
            ? filterByRelevance(dateFiltered, requiredTermGroups, excludedTerms, policy)
            : dateFiltered;
  const entityFiltered = preserveUnfiltered
    ? relevanceFiltered
    : evidenceResolutionApplied
      ? filterByEvidenceQuery(relevanceFiltered, searchText)
      : dynamicEntityProfile === null
        ? relevanceFiltered
        : filterByDynamicEntity(relevanceFiltered, dynamicEntityProfile);
  const platformRanked =
    preserveUnfiltered || datasetRequireAllTerms
      ? filterDatasetCandidates(
          entityFiltered,
          actor === "twitter_search_tweets",
          mediaOnly,
          officialSources,
          language,
        )
      : commentActor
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
            limit,
          )
        : actor === "twitter_search_tweets" ||
            actor === "keyword_search" ||
            actor === "hashtag_search"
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
              true,
              limit,
              requestedScheduleInclusive(input),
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
      ? datasetRequireAllTerms
        ? {
            relevanceFilter: {
              requiredTermGroups,
              strict: true,
              minimumGroupMatches: requiredTermGroups.length,
              source: "dataset-required-terms",
              corpusRankingBypassed: true,
            },
          }
        : requiredTermGroups.length > 0
          ? {
              relevanceFilter: {
                requiredTermGroups,
                excludedTerms,
                strict: false,
                minimumGroupMatches: policy.minimumGroupMatches,
                anchorRequired: policy.anchorRequired,
                mandatoryGroupIndexes: policy.mandatoryGroupIndexes,
                source: explicitRequiredTermGroups.length > 0 ? "explicit" : "automatic",
                corpusRankingBypassed: true,
              },
            }
          : { relevanceFilter: { bypassed: true, reason: "dataset-corpus" } }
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
    ...(evidenceResolutionApplied
      ? {
          entityMatching: {
            ...resolveEvidenceQuery(searchText, primaryItems(dateFiltered)).observability,
            rawQuery: searchText,
            engagementUsedForRelevance: false,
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
