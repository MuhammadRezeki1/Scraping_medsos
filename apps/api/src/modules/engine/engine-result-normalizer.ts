type JsonRecord = Record<string, unknown>;

import { normalizeRelevanceMode, type SearchRelevanceMode } from "./engine-search-query";

export const ENGINE_RESULT_NORMALIZER_VERSION = 3;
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

function nestedNumeric(value: JsonRecord, keys: string[], depth = 0): number {
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "number" && Number.isFinite(candidate)) return candidate;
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
  return views * 0.01 + likes + comments * 2 + shares * 3 + Math.log10(followers + 1) * 10;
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
  for (const key of ["tweet_id", "post_id", "video_id", "shortcode", "id", "url", "permalink"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return contentSearchText(value).slice(0, 500);
}

function filterDeduplicateAndRank(value: unknown, excludeRetweets: boolean, depth = 0): unknown {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    if (value.some(looksLikeContent)) {
      const unique = new Map<string, JsonRecord>();
      for (const item of value) {
        if (!looksLikeContent(item) || (excludeRetweets && isTwitterRetweet(item))) continue;
        const identity = contentIdentity(item);
        const previous = unique.get(identity);
        if (!previous || engagementScore(item) > engagementScore(previous)) {
          unique.set(identity, item);
        }
      }
      return [...unique.values()].sort(
        (left, right) => engagementScore(right) - engagementScore(left),
      );
    }
    return value.map((item) => filterDeduplicateAndRank(item, excludeRetweets, depth + 1));
  }
  if (!isRecord(value)) return value;
  const ranked: JsonRecord = { ...value };
  for (const key of [...COLLECTION_KEYS, ...ENVELOPE_KEYS]) {
    if (value[key] !== undefined) {
      ranked[key] = filterDeduplicateAndRank(value[key], excludeRetweets, depth + 1);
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

interface RelevancePolicy {
  minimumGroupMatches: number;
  anchorRequired: boolean;
  mandatoryGroupIndexes: number[];
}

function relevancePolicy(groups: string[][], mode: SearchRelevanceMode): RelevancePolicy {
  if (groups.length === 0) {
    return { minimumGroupMatches: 0, anchorRequired: false, mandatoryGroupIndexes: [] };
  }
  if (mode === "broad") {
    return {
      minimumGroupMatches: 1,
      anchorRequired: true,
      mandatoryGroupIndexes: [0],
    };
  }
  if (groups.length <= 2) {
    return {
      minimumGroupMatches: groups.length,
      anchorRequired: true,
      mandatoryGroupIndexes: groups.map((_, index) => index),
    };
  }
  return {
    // Three actor/object/action groups become actor + one contextual group.
    // Four comma-separated search concepts become the anchor + one companion.
    minimumGroupMatches: Math.max(2, Math.ceil(groups.length / 2)),
    anchorRequired: true,
    // Generated precision groups are ordered actor, object, action. Keep both
    // actor and object mandatory so generic action words such as "swasembada"
    // cannot pull an unrelated post into the result set. Comma-separated
    // singleton concepts retain anchor + companion behavior.
    mandatoryGroupIndexes: groups[1]!.length > 1 ? [0, 1] : [0],
  };
}

function updateCollectionCounts(value: JsonRecord, count: number): void {
  for (const key of ["total_fetched", "total_results", "total_items", "records", "count"]) {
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

export function engineResultRecords(payload: unknown): number {
  const result = isRecord(payload) && "result" in payload ? payload.result : payload;
  const items = primaryItems(result);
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
  const explicitRequiredTermGroups = requestedRequiredTermGroups(input);
  const requiredTermGroups =
    explicitRequiredTermGroups.length > 0
      ? explicitRequiredTermGroups
      : automaticRequiredTermGroups(input);
  const explicitExcludedTerms = requestedExcludedTerms(input);
  const excludedTerms = uniqueTerms(
    [...explicitExcludedTerms, ...automaticExcludedTerms(input, requiredTermGroups.flat())],
    30,
  );
  const actor = requestedActor(input);
  const relevanceMode =
    isRecord(input) && isRecord(input.params)
      ? normalizeRelevanceMode(input.params.relevance_mode ?? input.params.search_scope)
      : "strict";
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
    requiredTermGroups.length > 0 || excludedTerms.length > 0
      ? filterByRelevance(dateFiltered, requiredTermGroups, excludedTerms, policy)
      : dateFiltered;
  const platformRanked =
    actor === "twitter_search_tweets" || actor === "keyword_search" || actor === "hashtag_search"
      ? filterDeduplicateAndRank(relevanceFiltered, actor === "twitter_search_tweets")
      : relevanceFiltered;
  const result = limit === null ? platformRanked : capResult(platformRanked, { value: limit });
  const records = primaryItems(result).length;
  return {
    ...payload,
    normalizerVersion: ENGINE_RESULT_NORMALIZER_VERSION,
    records,
    result,
    ...(requiredTermGroups.length > 0 || excludedTerms.length > 0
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
