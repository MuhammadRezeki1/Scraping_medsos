export const COMMENT_SELECTION_STRATEGIES = [
  "representative",
  "top_engagement",
  "latest_activity",
  "deep_investigation",
] as const;

export type CommentSelectionStrategy = (typeof COMMENT_SELECTION_STRATEGIES)[number];

export const FINAL_TOP_COMMENT_LIMIT = 10;
export const MAX_TOP_COMMENT_LIMIT = 100;
export const COMMENT_CANDIDATE_LIMIT = 100;

export interface RankedComment {
  externalId: string;
  author: string;
  text: string;
  likes: number;
  replies: number;
  postedAt: string | null;
  verified: boolean;
  creatorReply: boolean;
  threadDepth: number;
  score: number;
  categories: CommentSelectionCategory[];
  raw: Record<string, unknown>;
}

export type CommentSelectionCategory =
  "top" | "representative" | "narrative" | "contrarian" | "influential";

export interface CommentSelectionResult {
  strategy: CommentSelectionStrategy;
  candidateCount: number;
  validCandidateCount: number;
  invalidCandidateCount: number;
  duplicateCandidateCount: number;
  selected: RankedComment[];
  groups: Record<CommentSelectionCategory, RankedComment[]>;
}

type Candidate = Omit<RankedComment, "score" | "categories"> & {
  likeNorm: number;
  replyNorm: number;
  recency: number;
  relevance: number;
  semantic: number;
  narrative: number;
  contrarian: number;
};

const SPAM_PATTERNS = [
  /(?:https?:\/\/|www\.)\S+/i,
  /(?:wa|whatsapp|telegram|dm)\s*[:+]?\s*\d{6,}/i,
  /(?:promo|diskon|jual|slot|gacor|cuan)\b.*(?:klik|link|dm|wa)/i,
  /(?:@[\w.]+\s*){5,}/u,
];
const CONTRARIAN_TERMS = new Set([
  "tidak",
  "bukan",
  "jangan",
  "gagal",
  "bohong",
  "salah",
  "tolak",
  "kritik",
  "namun",
  "tetapi",
  "masalah",
  "buruk",
  "kecewa",
  "mustahil",
  "hoaks",
]);

export function selectComments(
  records: Array<Record<string, unknown>>,
  options: {
    strategy?: CommentSelectionStrategy;
    maxCandidates?: number;
    keyword?: string;
    selectedLimit?: number;
  } = {},
): CommentSelectionResult {
  const strategy = normalizeStrategy(options.strategy);
  const maximum = Math.max(
    1,
    Math.min(COMMENT_CANDIDATE_LIMIT, Math.trunc(options.maxCandidates ?? COMMENT_CANDIDATE_LIMIT)),
  );
  const selectedLimit = Math.max(
    1,
    Math.min(MAX_TOP_COMMENT_LIMIT, Math.trunc(options.selectedLimit ?? FINAL_TOP_COMMENT_LIMIT)),
  );
  const keywordTokens = tokens(options.keyword ?? "");
  const deduplicated = new Map<
    string,
    Omit<
      Candidate,
      "likeNorm" | "replyNorm" | "recency" | "relevance" | "semantic" | "narrative" | "contrarian"
    >
  >();
  let invalidCandidateCount = 0;
  let duplicateCandidateCount = 0;
  records.slice(0, maximum).forEach((raw) => {
    const text = textField(raw, ["text", "comment", "content", "body", "full_text"]);
    if (!validText(text) || SPAM_PATTERNS.some((pattern) => pattern.test(text))) {
      invalidCandidateCount += 1;
      return;
    }
    const authorRecord = record(raw.author) ?? record(raw.user) ?? {};
    const author =
      textField(raw, ["username", "author", "screen_name", "display_name", "nickname"]) ||
      textField(authorRecord, ["username", "unique_id", "screen_name", "display_name", "name"]) ||
      "unknown";
    const postedAt = dateField(raw, [
      "created_at",
      "create_time",
      "timestamp",
      "posted_at",
      "postedAt",
      "date",
    ]);
    const sourceExternalId = textField(raw, [
      "id",
      "comment_id",
      "commentId",
      "cid",
      "reply_tweet_id",
      "externalId",
    ]);
    // A platform comment id is the authoritative identity. If it is absent,
    // use only fields already supplied by the actor; this remains stable across
    // retries and does not merge legitimate identical replies from two users.
    const duplicateKey = sourceExternalId
      ? `id:${sourceExternalId}`
      : `fallback:${normalize(author)}|${normalize(text)}|${postedAt ?? ""}`;
    const candidate = {
      externalId: sourceExternalId || duplicateKey,
      author,
      text: text.trim(),
      likes: metric(raw, [
        "like_count",
        "likes",
        "likes_count",
        "digg_count",
        "favorite_count",
        "likeCount",
      ]),
      replies: metric(raw, [
        "reply_count",
        "replies",
        "replies_count",
        "child_comment_count",
        "replyCount",
      ]),
      postedAt,
      verified:
        bool(raw, ["is_verified", "verified"]) || bool(authorRecord, ["is_verified", "verified"]),
      creatorReply: bool(raw, ["is_creator_reply", "creator_reply", "author_is_creator"]),
      threadDepth: Math.max(0, metric(raw, ["thread_depth", "depth", "reply_depth"])),
      raw,
    };
    const current = deduplicated.get(duplicateKey);
    if (current) duplicateCandidateCount += 1;
    if (!current || compareTopEngagement(candidate, current) < 0) {
      deduplicated.set(duplicateKey, candidate);
    }
  });
  const rawCandidates = [...deduplicated.values()];

  const likeMax = Math.max(1, ...rawCandidates.map((item) => Math.log1p(item.likes)));
  const replyMax = Math.max(1, ...rawCandidates.map((item) => Math.log1p(item.replies)));
  const depthMax = Math.max(1, ...rawCandidates.map((item) => item.threadDepth));
  const narrativeFrequency = new Map<string, number>();
  for (const item of rawCandidates) {
    for (const token of tokens(item.text).filter((value) => value.length >= 5)) {
      narrativeFrequency.set(token, (narrativeFrequency.get(token) ?? 0) + 1);
    }
  }
  const narrativeMax = Math.max(1, ...narrativeFrequency.values());
  const candidates: Candidate[] = rawCandidates.map((item) => {
    const commentTokens = tokens(item.text);
    const overlap = keywordTokens.length
      ? keywordTokens.filter((token) => commentTokens.includes(token)).length / keywordTokens.length
      : 0;
    const narrative = Math.max(
      0,
      ...commentTokens.map((token) => (narrativeFrequency.get(token) ?? 0) / narrativeMax),
    );
    const age = item.postedAt ? Date.now() - Date.parse(item.postedAt) : Number.POSITIVE_INFINITY;
    return {
      ...item,
      likeNorm: Math.log1p(item.likes) / likeMax,
      replyNorm: Math.log1p(item.replies) / replyMax,
      recency: Number.isFinite(age) ? Math.exp(-Math.max(0, age) / (7 * 86_400_000)) : 0,
      relevance: overlap,
      semantic: overlap,
      narrative,
      contrarian: commentTokens.filter((token) => CONTRARIAN_TERMS.has(token)).length > 0 ? 1 : 0,
      threadDepth: item.threadDepth / depthMax,
    };
  });

  const scoreFor = (item: Candidate, selectedStrategy: CommentSelectionStrategy) => {
    if (selectedStrategy === "top_engagement") {
      return item.likeNorm * 0.6 + item.replyNorm * 0.3 + Number(item.verified) * 0.1;
    }
    if (selectedStrategy === "latest_activity") {
      return item.recency * 0.6 + item.likeNorm * 0.2 + item.replyNorm * 0.2;
    }
    if (selectedStrategy === "deep_investigation") {
      return (
        item.threadDepth * 0.2 +
        Number(item.creatorReply) * 0.2 +
        Number(item.verified) * 0.15 +
        item.semantic * 0.2 +
        item.replyNorm * 0.1 +
        item.likeNorm * 0.05 +
        item.narrative * 0.1
      );
    }
    return (
      item.likeNorm * 0.3 +
      item.replyNorm * 0.2 +
      item.relevance * 0.2 +
      Number(item.verified) * 0.15 +
      Number(item.creatorReply) * 0.15
    );
  };
  // Persistence and presentation are separate concerns. The ingestion layer
  // keeps every valid candidate, while Top Comment display only considers a
  // verified positive like count. Missing/unavailable likes stay persisted but
  // are ineligible for display just like an explicit zero.
  const displayCandidates = candidates.filter((item) => item.likes > 0);
  const ranked = (selectedStrategy: CommentSelectionStrategy) =>
    [...displayCandidates].sort((left, right) => {
      if (selectedStrategy === "top_engagement") {
        return compareTopEngagement(left, right);
      }
      return (
        scoreFor(right, selectedStrategy) - scoreFor(left, selectedStrategy) ||
        right.likes - left.likes ||
        right.replies - left.replies ||
        postedAtTimestamp(right.postedAt) - postedAtTimestamp(left.postedAt) ||
        left.externalId.localeCompare(right.externalId)
      );
    });
  const top = ranked("top_engagement").slice(0, Math.min(5, selectedLimit));
  const representative = ranked("representative").slice(0, Math.min(5, selectedLimit));
  const narrative = ranked("deep_investigation")
    .filter((item) => item.narrative > 0 || item.threadDepth > 0 || item.creatorReply)
    .slice(0, Math.min(5, selectedLimit));
  const contrarian = [...displayCandidates]
    .filter((item) => item.contrarian > 0)
    .sort((left, right) => right.replyNorm + right.likeNorm - left.replyNorm - left.likeNorm)
    .slice(0, Math.min(5, selectedLimit));
  const influential = ranked("top_engagement")
    .filter((item) => item.verified || item.creatorReply || item.likeNorm >= 0.5)
    .slice(0, Math.min(5, selectedLimit));
  const groups = { top, representative, narrative, contrarian, influential };
  const categoryMap = new Map<string, Set<CommentSelectionCategory>>();
  for (const [category, values] of Object.entries(groups) as Array<
    [CommentSelectionCategory, Candidate[]]
  >) {
    for (const item of values) {
      const categories = categoryMap.get(item.externalId) ?? new Set<CommentSelectionCategory>();
      categories.add(category);
      categoryMap.set(item.externalId, categories);
    }
  }
  // The configured strategy controls the final deterministic selection. The
  // scheduler defaults to a strict like-descending order and may expose up to
  // 50 comments per post without returning the complete candidate pool.
  const primary = ranked(strategy).slice(0, selectedLimit);
  const selectedCandidates = primary;
  const selected = selectedCandidates.map((item) => ({
    externalId: item.externalId,
    author: item.author,
    text: item.text,
    likes: item.likes,
    replies: item.replies,
    postedAt: item.postedAt,
    verified: item.verified,
    creatorReply: item.creatorReply,
    threadDepth: item.threadDepth,
    score: Number(scoreFor(item, strategy).toFixed(6)),
    categories: [
      ...(categoryMap.get(item.externalId) ??
        new Set<CommentSelectionCategory>(["representative"])),
    ],
    raw: item.raw,
  }));
  const selectedById = new Map(selected.map((item) => [item.externalId, item]));
  const publicGroups = Object.fromEntries(
    (Object.entries(groups) as Array<[CommentSelectionCategory, Candidate[]]>).map(
      ([category, values]) => [
        category,
        values.flatMap((item) => selectedById.get(item.externalId) ?? []),
      ],
    ),
  ) as Record<CommentSelectionCategory, RankedComment[]>;
  return {
    strategy,
    candidateCount: Math.min(records.length, maximum),
    validCandidateCount: candidates.length,
    invalidCandidateCount,
    duplicateCandidateCount,
    selected,
    groups: publicGroups,
  };
}

function compareTopEngagement(
  left: Pick<Candidate, "likes" | "replies" | "postedAt" | "externalId">,
  right: Pick<Candidate, "likes" | "replies" | "postedAt" | "externalId">,
): number {
  return (
    right.likes - left.likes ||
    right.replies - left.replies ||
    postedAtTimestamp(right.postedAt) - postedAtTimestamp(left.postedAt) ||
    left.externalId.localeCompare(right.externalId)
  );
}

function postedAtTimestamp(value: string | null): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

export function normalizeStrategy(value: unknown): CommentSelectionStrategy {
  return COMMENT_SELECTION_STRATEGIES.includes(value as CommentSelectionStrategy)
    ? (value as CommentSelectionStrategy)
    : "representative";
}

function validText(value: string): boolean {
  if (!value.trim()) return false;
  const alphanumeric = value.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  return alphanumeric >= 3;
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();
}

function tokens(value: string): string[] {
  return normalize(value).match(/[\p{L}\p{N}]+/gu) ?? [];
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textField(value: Record<string, unknown>, fields: string[]): string {
  for (const field of fields) {
    const candidate = value[field];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return "";
}

function metric(value: Record<string, unknown>, fields: string[]): number {
  const stats = record(value.stats) ?? {};
  for (const field of fields) {
    const candidate = Number(value[field] ?? stats[field]);
    if (Number.isFinite(candidate) && candidate >= 0) return candidate;
  }
  return 0;
}

function bool(value: Record<string, unknown>, fields: string[]): boolean {
  return fields.some(
    (field) => value[field] === true || value[field] === 1 || value[field] === "true",
  );
}

function dateField(value: Record<string, unknown>, fields: string[]): string | null {
  for (const field of fields) {
    const candidate = value[field];
    const date =
      typeof candidate === "number"
        ? new Date(candidate * (candidate > 1_000_000_000_000 ? 1 : 1_000))
        : typeof candidate === "string"
          ? new Date(candidate)
          : null;
    if (date && !Number.isNaN(date.getTime())) return date.toISOString();
  }
  return null;
}
