type JsonRecord = Record<string, unknown>;

export const EVIDENCE_QUERY_LIMITS = {
  maxQueryVariants: envNumber("QUERY_MAX_VARIANTS", 5, 1, 12),
  maxEntityCandidates: envNumber("QUERY_MAX_ENTITY_CANDIDATES", 12, 1, 50),
  maxInitialCandidates: envNumber("QUERY_MAX_INITIAL_CANDIDATES", 300, 30, 800),
  maxTotalCandidates: envNumber("QUERY_MAX_TOTAL_CANDIDATES", 800, 100, 2_000),
  maxExpansionRounds: envNumber("QUERY_MAX_EXPANSION_ROUNDS", 3, 0, 6),
  maxFuzzyDistance: envNumber("QUERY_MAX_FUZZY_DISTANCE", 3, 0, 6),
  strongConfidence: envNumber("QUERY_STRONG_CONFIDENCE", 0.9, 0.8, 1),
  secondaryConfidence: envNumber("QUERY_SECONDARY_CONFIDENCE", 0.75, 0.5, 0.95),
  minimumPostRelevance: envNumber("QUERY_MIN_POST_RELEVANCE", 0.75, 0.5, 1),
} as const;

export type EntityResolutionState = "resolved" | "secondary" | "unresolved";

export interface EvidenceEntityCandidate {
  value: string;
  confidence: number;
  state: EntityResolutionState;
  supportCount: number;
  distinctAuthors: number;
  evidence: {
    name: number;
    username: number;
    hashtag: number;
    content: number;
    semantic: number;
    identityConsistency: number;
    crossResultConsistency: number;
  };
  discoveredFrom: string[];
}

export interface EvidenceQueryResolution<T extends JsonRecord> {
  rawQuery: string;
  normalizedQuery: string;
  state: EntityResolutionState;
  resolvedEntity: string | null;
  activeVariants: string[];
  candidates: EvidenceEntityCandidate[];
  accepted: Array<T & JsonRecord>;
  rejectedCount: number;
  observability: {
    strategy: "evidence_first_entity_resolution_v1";
    inputCount: number;
    acceptedCount: number;
    rejectedCount: number;
    duplicateCount: number;
    candidateCount: number;
    expansionRounds: number;
  };
}

interface ItemEvidence {
  item: JsonRecord;
  text: string;
  names: string[];
  usernames: string[];
  hashtags: string[];
  mentions: string[];
  authorKey: string;
  semanticHint: number;
}

interface CandidateAccumulator {
  value: string;
  sources: Set<string>;
  supportingItems: Set<number>;
  authors: Set<string>;
  name: number;
  username: number;
  hashtag: number;
  semantic: number;
}

const TEXT_KEYS = new Set([
  "text",
  "caption",
  "content",
  "full_text",
  "description",
  "title",
  "rawContent",
  "tweet_text",
]);
const NAME_KEYS = new Set([
  "authorDisplayName",
  "author_name",
  "display_name",
  "displayName",
  "full_name",
  "fullName",
  "name",
  "source",
  "publisher",
  "source_name",
  "publication",
]);
const USERNAME_KEYS = new Set([
  "authorUsername",
  "author_username",
  "username",
  "screen_name",
  "screenName",
  "unique_id",
  "uniqueId",
]);
const ENTITY_ROLE_TOKENS = new Set([
  "mayor",
  "seskab",
  "sekretaris",
  "kabinet",
  "presiden",
  "wakil",
  "menteri",
  "menkeu",
  "menko",
  "gubernur",
  "bupati",
  "wali",
  "kota",
  "jenderal",
  "kolonel",
  "kapolri",
  "panglima",
]);

export function normalizeEvidenceQuery(value: unknown): string {
  return String(value ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/(?:^|\s)-(?:filter|is|has):\S+/gi, " ")
    .replace(/(?:^|\s)(?:lang|from|since|until):\S+/gi, " ")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("id-ID")
    .replace(/[_./\\-]+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function resolveEvidenceQuery<T extends JsonRecord>(
  rawQuery: string,
  items: T[],
): EvidenceQueryResolution<T> {
  const normalizedQuery = normalizeEvidenceQuery(rawQuery);
  const bounded = items.slice(0, EVIDENCE_QUERY_LIMITS.maxInitialCandidates);
  const evidence = bounded.map(readItemEvidence);
  const discoveredCandidates = discoverCandidates(normalizedQuery, evidence);
  const acronym = supportedQueryAcronym(normalizedQuery, evidence);
  const candidates = [
    ...(acronym ? [acronym] : []),
    ...discoveredCandidates.filter((candidate) => candidate.value !== acronym?.value),
  ]
    .sort(
      (left, right) => right.confidence - left.confidence || right.supportCount - left.supportCount,
    )
    .slice(0, EVIDENCE_QUERY_LIMITS.maxEntityCandidates);
  const activeCandidates = candidates.filter(
    (candidate) => candidate.confidence >= EVIDENCE_QUERY_LIMITS.secondaryConfidence,
  );
  const top = activeCandidates[0] ?? null;
  const state: EntityResolutionState =
    top === null
      ? "unresolved"
      : top.confidence >= EVIDENCE_QUERY_LIMITS.strongConfidence
        ? "resolved"
        : "secondary";
  const ambiguousSingleToken = normalizedQuery.split(" ").filter(Boolean).length < 2;
  const approvedCandidates = ambiguousSingleToken ? [] : activeCandidates;
  const activeVariants = unique([
    normalizedQuery,
    ...approvedCandidates.map((candidate) => candidate.value),
  ]).slice(0, EVIDENCE_QUERY_LIMITS.maxQueryVariants);
  const accepted = evidence.flatMap((entry, index) => {
    const validation = validateItem(normalizedQuery, entry, approvedCandidates);
    if (!validation.accepted) return [];
    return [
      {
        ...(bounded[index] as T),
        dynamic_entity_matching: true,
        entity_match_accepted: true,
        entity_match_type: validation.matchType,
        entity_matching_score: round(validation.relevance * 100),
        caption_relevance_score: round(validation.relevance * 100),
        semantic_context_score: round(validation.semantic * 100),
        entity_match_priority: validation.matchPriority,
        matched_entity: validation.matchedEntity,
        query_resolution: {
          strategy: "evidence_first_entity_resolution_v1",
          raw_query: rawQuery,
          normalized_query: normalizedQuery,
          state,
          resolved_entity: state === "resolved" ? (top?.value ?? null) : null,
          candidate_confidence: validation.candidateConfidence,
          candidate_support_count: validation.supportCount,
          match_priority: validation.matchPriority,
          relevance_evidence: validation.evidence,
          engagement_used_for_relevance: false,
        },
      },
    ];
  });
  const deduplicated = deduplicate(accepted);
  const duplicateCount = accepted.length - deduplicated.length;
  return {
    rawQuery,
    normalizedQuery,
    state,
    resolvedEntity: state === "resolved" ? (top?.value ?? null) : null,
    activeVariants,
    candidates,
    accepted: deduplicated as Array<T & JsonRecord>,
    rejectedCount: bounded.length - accepted.length,
    observability: {
      strategy: "evidence_first_entity_resolution_v1",
      inputCount: bounded.length,
      acceptedCount: deduplicated.length,
      rejectedCount: bounded.length - accepted.length,
      duplicateCount,
      candidateCount: candidates.length,
      expansionRounds: candidates.length > 0 ? 1 : 0,
    },
  };
}

function supportedQueryAcronym(
  normalizedQuery: string,
  items: ItemEvidence[],
): EvidenceEntityCandidate | null {
  const value = evidenceQueryAcronym(normalizedQuery);
  if (!value) return null;

  const supportingItems = new Set<number>();
  const authors = new Set<string>();
  items.forEach((item, index) => {
    const searchable = [item.text, ...item.names, ...item.usernames].join(" ");
    if (!containsPhrase(searchable, value)) return;
    supportingItems.add(index);
    if (item.authorKey) authors.add(item.authorKey);
  });
  // An acronym is only promoted when independent evidence repeats it. This
  // prevents a single coincidental short token from broadening the query.
  if (supportingItems.size < 3 || authors.size < 3) return null;

  return scoreCandidate(
    {
      value,
      sources: new Set(["query_acronym"]),
      supportingItems,
      authors,
      name: 0,
      username: 0,
      hashtag: 0,
      semantic: 0,
    },
    normalizedQuery,
  );
}

export function evidenceQueryAcronym(value: unknown): string | null {
  const queryTokens = tokens(normalizeEvidenceQuery(value));
  if (queryTokens.length < 3 || queryTokens.length > 8) return null;
  const acronym = queryTokens.map((token) => token[0]).join("");
  return acronym.length >= 3 && acronym.length <= 8 ? acronym : null;
}

function discoverCandidates(
  normalizedQuery: string,
  items: ItemEvidence[],
): EvidenceEntityCandidate[] {
  if (!normalizedQuery) return [];
  const queryTokens = tokens(normalizedQuery);
  const accumulators = new Map<string, CandidateAccumulator>();
  const add = (rawValue: string, source: string, itemIndex: number, fieldSimilarity = 0) => {
    const value = normalizeEvidenceQuery(rawValue).replace(/^[@#]/, "");
    if (!value || value === normalizedQuery || value.length < 3) return;
    const candidateTokens = tokens(value);
    if (
      queryTokens.length >= 2 &&
      candidateTokens.length === 1 &&
      queryTokens.includes(candidateTokens[0] ?? "")
    ) {
      return;
    }
    const distance = levenshtein(compact(value), compact(normalizedQuery));
    const similarity = stringSimilarity(value, normalizedQuery);
    if (
      distance > EVIDENCE_QUERY_LIMITS.maxFuzzyDistance &&
      similarity < 0.72 &&
      tokenOverlap(value, normalizedQuery) < 0.5
    ) {
      return;
    }
    const existing = accumulators.get(value) ?? {
      value,
      sources: new Set<string>(),
      supportingItems: new Set<number>(),
      authors: new Set<string>(),
      name: 0,
      username: 0,
      hashtag: 0,
      semantic: 0,
    };
    existing.sources.add(source);
    existing.supportingItems.add(itemIndex);
    const author = items[itemIndex]?.authorKey;
    if (author) existing.authors.add(author);
    if (source === "display_name") existing.name = Math.max(existing.name, fieldSimilarity);
    if (source === "username") existing.username = Math.max(existing.username, fieldSimilarity);
    if (source === "hashtag" || source === "mention") {
      existing.hashtag = Math.max(existing.hashtag, fieldSimilarity);
    }
    existing.semantic = Math.max(existing.semantic, items[itemIndex]?.semanticHint ?? 0);
    accumulators.set(value, existing);
  };

  items.forEach((item, itemIndex) => {
    for (const name of item.names)
      add(name, "display_name", itemIndex, stringSimilarity(name, normalizedQuery));
    for (const username of item.usernames) {
      add(
        username,
        "username",
        itemIndex,
        stringSimilarity(compact(username), compact(normalizedQuery)),
      );
    }
    for (const hashtag of item.hashtags)
      add(hashtag, "hashtag", itemIndex, stringSimilarity(hashtag, normalizedQuery));
    for (const mention of item.mentions)
      add(mention, "mention", itemIndex, stringSimilarity(mention, normalizedQuery));
    const words = tokens(item.text);
    const lengths = uniqueNumbers([queryTokens.length, queryTokens.length + 1]).filter(
      (length) => length > 0 && length <= 6,
    );
    for (const length of lengths) {
      for (let start = 0; start + length <= words.length; start += 1) {
        add(words.slice(start, start + length).join(" "), "content_window", itemIndex);
      }
    }
  });

  return [...accumulators.values()]
    .map((candidate) => scoreCandidate(candidate, normalizedQuery))
    .sort(
      (left, right) => right.confidence - left.confidence || right.supportCount - left.supportCount,
    )
    .slice(0, EVIDENCE_QUERY_LIMITS.maxEntityCandidates);
}

function scoreCandidate(
  candidate: CandidateAccumulator,
  normalizedQuery: string,
): EvidenceEntityCandidate {
  const supportCount = candidate.supportingItems.size;
  const distinctAuthors = candidate.authors.size;
  const content = Math.min(1, supportCount / 3);
  const crossResultConsistency = Math.min(1, distinctAuthors / 3);
  const identityConsistency = Math.min(1, supportCount / 3);
  const evidence = {
    name: candidate.name,
    username: candidate.username,
    hashtag: candidate.hashtag,
    content,
    semantic: candidate.semantic,
    identityConsistency,
    crossResultConsistency,
  };
  // Edit distance only discovers candidates. Confidence requires independent
  // evidence across content, identity fields, and multiple result authors.
  const evidenceConfidence =
    evidence.name * 0.08 +
    evidence.username * 0.04 +
    evidence.hashtag * 0.03 +
    evidence.content * 0.35 +
    evidence.semantic * 0.1 +
    evidence.identityConsistency * 0.15 +
    evidence.crossResultConsistency * 0.25;
  const roleAlias = isEntityRoleAlias(normalizedQuery, candidate.value);
  if (roleAlias) candidate.sources.add("role_alias");
  const confidence = round(
    Math.max(evidenceConfidence, roleAlias ? EVIDENCE_QUERY_LIMITS.secondaryConfidence : 0),
  );
  return {
    value: candidate.value,
    confidence,
    state:
      confidence >= EVIDENCE_QUERY_LIMITS.strongConfidence
        ? "resolved"
        : confidence >= EVIDENCE_QUERY_LIMITS.secondaryConfidence
          ? "secondary"
          : "unresolved",
    supportCount,
    distinctAuthors,
    evidence,
    discoveredFrom: [...candidate.sources].sort(),
  };
}

function isEntityRoleAlias(query: string, candidate: string): boolean {
  const queryTokens = tokens(query);
  const candidateTokens = tokens(candidate);
  if (
    queryTokens.length < 2 ||
    candidateTokens.length < 2 ||
    candidateTokens.length > 4 ||
    candidateTokens.some((token) => /^\d+$/.test(token))
  ) {
    return false;
  }
  const shared = queryTokens.filter(
    (token) =>
      token.length >= 4 && candidateTokens.includes(token) && !ENTITY_ROLE_TOKENS.has(token),
  );
  if (shared.length === 0) return false;
  const queryRoleTokens = queryTokens.filter((token) => !shared.includes(token));
  const candidateRoleTokens = candidateTokens.filter((token) => !shared.includes(token));
  return (
    queryRoleTokens.length > 0 &&
    candidateRoleTokens.length > 0 &&
    queryRoleTokens.every((token) => ENTITY_ROLE_TOKENS.has(token)) &&
    candidateRoleTokens.every((token) => ENTITY_ROLE_TOKENS.has(token))
  );
}

function validateItem(
  normalizedQuery: string,
  item: ItemEvidence,
  candidates: EvidenceEntityCandidate[],
) {
  const searchable = normalizeEvidenceQuery(
    [item.text, ...item.names, ...item.usernames, ...item.hashtags, ...item.mentions].join(" "),
  );
  const compactQuery = compact(normalizedQuery);
  if (
    compactQuery &&
    [...item.hashtags, ...item.mentions, ...item.usernames].some(
      (identity) => compact(identity) === compactQuery,
    )
  ) {
    return {
      accepted: true,
      matchType: "raw_identity_exact",
      matchedEntity: normalizedQuery,
      candidateConfidence: 1,
      relevance: 0.95,
      semantic: item.semanticHint,
      supportCount: 1,
      matchPriority: 4,
      evidence: ["raw_identity_exact"],
    };
  }
  if (containsPhrase(searchable, normalizedQuery)) {
    return {
      accepted: true,
      matchType: "raw_query_exact",
      matchedEntity: normalizedQuery,
      candidateConfidence: 1,
      relevance: 1,
      semantic: item.semanticHint,
      supportCount: 1,
      matchPriority: 5,
      evidence: ["raw_query_exact"],
    };
  }
  if (compactQuery.length >= 5 && compact(searchable).includes(compactQuery)) {
    return {
      accepted: true,
      matchType: "raw_query_compact",
      matchedEntity: normalizedQuery,
      candidateConfidence: 0.98,
      relevance: 0.94,
      semantic: item.semanticHint,
      supportCount: 1,
      matchPriority: 4,
      evidence: ["raw_query_compact"],
    };
  }
  const matched = candidates.find(
    (candidate) =>
      containsPhrase(searchable, candidate.value) ||
      (compact(candidate.value).length >= 5 &&
        compact(searchable).includes(compact(candidate.value))),
  );
  if (matched) {
    const calibratedRelevance =
      matched.confidence >= EVIDENCE_QUERY_LIMITS.strongConfidence
        ? 0.9 + (matched.confidence - EVIDENCE_QUERY_LIMITS.strongConfidence)
        : 0.82 +
          ((matched.confidence - EVIDENCE_QUERY_LIMITS.secondaryConfidence) /
            Math.max(
              0.01,
              EVIDENCE_QUERY_LIMITS.strongConfidence - EVIDENCE_QUERY_LIMITS.secondaryConfidence,
            )) *
            0.08;
    return {
      accepted: true,
      matchType: "evidence_resolved_entity",
      matchedEntity: matched.value,
      candidateConfidence: matched.confidence,
      relevance: Math.min(1, calibratedRelevance),
      semantic: Math.max(item.semanticHint, matched.evidence.semantic),
      supportCount: matched.supportCount,
      matchPriority: matched.confidence >= EVIDENCE_QUERY_LIMITS.strongConfidence ? 3 : 2,
      evidence: matched.discoveredFrom,
    };
  }
  return {
    accepted: false,
    matchType: "none",
    matchedEntity: null,
    candidateConfidence: 0,
    relevance: 0,
    semantic: item.semanticHint,
    supportCount: 0,
    matchPriority: 0,
    evidence: [] as string[],
  };
}

function readItemEvidence(value: JsonRecord): ItemEvidence {
  const text: string[] = [];
  const names: string[] = [];
  const usernames: string[] = [];
  collectFields(value, text, names, usernames);
  const rawText = text.join(" ");
  const normalizedText = normalizeEvidenceQuery(rawText);
  const hashtags = unique(
    [...rawText.matchAll(/#([\p{L}\p{N}_]+)/gu)].flatMap((match) => {
      const raw = match[1] ?? "";
      const normalized = normalizeEvidenceQuery(raw);
      const merged = raw
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase("id-ID")
        .replace(/[^a-z0-9]/g, "");
      return normalized && merged && normalized !== merged ? [normalized, merged] : [normalized];
    }),
  );
  const mentions = unique(
    [...rawText.matchAll(/@([a-z0-9_]+)/gi)].map((match) => normalizeEvidenceQuery(match[1] ?? "")),
  );
  const normalizedNames = unique(names.map(normalizeEvidenceQuery));
  const normalizedUsernames = unique(
    usernames.map((item) => normalizeEvidenceQuery(item).replace(/^@/, "")),
  );
  const authorKey = normalizedUsernames[0] || normalizedNames[0] || "";
  return {
    item: value,
    text: normalizedText,
    names: normalizedNames,
    usernames: normalizedUsernames,
    hashtags,
    mentions,
    authorKey,
    semanticHint: semanticHint(value),
  };
}

function collectFields(
  value: unknown,
  text: string[],
  names: string[],
  usernames: string[],
  depth = 0,
): void {
  if (depth > 4 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    value.slice(0, 30).forEach((item) => collectFields(item, text, names, usernames, depth + 1));
    return;
  }
  if (typeof value !== "object") return;
  for (const [key, field] of Object.entries(value as JsonRecord)) {
    if (typeof field === "string") {
      if (TEXT_KEYS.has(key)) text.push(field);
      if (NAME_KEYS.has(key)) names.push(field);
      if (USERNAME_KEYS.has(key)) usernames.push(field);
      continue;
    }
    if (["raw", "author", "owner", "user", "account", "article"].includes(key)) {
      collectFields(field, text, names, usernames, depth + 1);
    }
  }
}

function semanticHint(value: JsonRecord): number {
  for (const key of ["semantic_similarity", "semantic_score", "semantic_context_score"]) {
    const numeric = Number(value[key]);
    if (Number.isFinite(numeric))
      return Math.max(0, Math.min(1, numeric > 1 ? numeric / 100 : numeric));
  }
  return 0;
}

function deduplicate<T extends JsonRecord>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const identity = stableIdentity(item);
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

function stableIdentity(item: JsonRecord): string {
  for (const key of [
    "id",
    "externalId",
    "external_id",
    "post_id",
    "tweet_id",
    "video_id",
    "article_id",
    "shortcode",
    "sourceUrl",
    "source_url",
    "url",
    "permalink",
  ]) {
    const value = item[key];
    if (typeof value === "string" && value.trim()) {
      if (["sourceUrl", "source_url", "url", "permalink"].includes(key)) {
        try {
          const url = new URL(value.trim());
          url.hash = "";
          for (const parameter of [...url.searchParams.keys()]) {
            if (/^(?:utm_.+|fbclid|gclid|ref|source)$/i.test(parameter)) {
              url.searchParams.delete(parameter);
            }
          }
          return `url:${url.toString().replace(/\/$/, "").toLowerCase()}`;
        } catch {
          // Fall through to the stable raw value.
        }
      }
      return `${key}:${value.trim().toLowerCase()}`;
    }
  }
  const evidence = readItemEvidence(item);
  return `fingerprint:${compact(evidence.authorKey)}:${compact(evidence.text).slice(0, 240)}`;
}

function containsPhrase(haystack: string, needle: string): boolean {
  if (!needle) return false;
  return ` ${haystack} `.includes(` ${needle} `);
}

function tokens(value: string): string[] {
  return normalizeEvidenceQuery(value).replace(/[@#]/g, " ").split(" ").filter(Boolean);
}

function compact(value: string): string {
  return normalizeEvidenceQuery(value).replace(/[^a-z0-9]/g, "");
}

function tokenOverlap(left: string, right: string): number {
  const leftTokens = new Set(tokens(left));
  const rightTokens = new Set(tokens(right));
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;
  const matches = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  return matches / Math.max(leftTokens.size, rightTokens.size);
}

function stringSimilarity(left: string, right: string): number {
  const a = compact(left);
  const b = compact(right);
  if (!a || !b) return 0;
  return Math.max(0, 1 - levenshtein(a, b) / Math.max(a.length, b.length));
}

function levenshtein(left: string, right: string): number {
  if (left === right) return 0;
  if (!left) return right.length;
  if (!right) return left.length;
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        (current[column - 1] ?? 0) + 1,
        (previous[column] ?? 0) + 1,
        (previous[column - 1] ?? 0) + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous[right.length] ?? Math.max(left.length, right.length);
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function uniqueNumbers(values: number[]): number[] {
  return [...new Set(values)];
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function envNumber(name: string, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}
