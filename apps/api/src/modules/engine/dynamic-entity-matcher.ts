export type DynamicEntityType =
  "person" | "organization" | "place" | "program" | "multi_word_phrase";

export type DynamicEntityMatchType =
  | "exact_phrase"
  | "near_phrase"
  | "alias"
  | "semantic_context"
  | "multi_token"
  | "single_token"
  | "none";

export interface DynamicEntityProfile {
  rawQuery: string;
  primaryPhrase: string;
  tokens: string[];
  entityType: DynamicEntityType;
  aliases: string[];
  nearPairs: Array<[string, string]>;
}

export interface DynamicEntityScore {
  accepted: boolean;
  matchType: DynamicEntityMatchType;
  matchedTokenCount: number;
  entityMatching: number;
  semanticContext: number;
  captionRelevance: number;
  engagement: number;
  finalScore: number;
}

export const DYNAMIC_ENTITY_SCORE_THRESHOLD = 55;
const SEMANTIC_ACCEPTANCE_THRESHOLD = 72;

const ORGANIZATION_MARKERS = new Set([
  "badan",
  "bank",
  "dinas",
  "indonesia",
  "institut",
  "kementerian",
  "komisi",
  "lembaga",
  "organisasi",
  "partai",
  "perusahaan",
  "polri",
  "tni",
  "universitas",
  "yayasan",
]);
const PLACE_MARKERS = new Set([
  "desa",
  "gunung",
  "kabupaten",
  "kecamatan",
  "kelurahan",
  "kota",
  "negara",
  "provinsi",
  "pulau",
]);
const PROGRAM_MARKERS = new Set([
  "agenda",
  "bantuan",
  "bergizi",
  "gerakan",
  "gratis",
  "inisiatif",
  "kebijakan",
  "makan",
  "operasi",
  "program",
  "proyek",
  "subsidi",
]);
const PERSON_ALIAS_PREFIXES = [
  "pak",
  "bapak",
  "ibu",
  "presiden",
  "menteri",
  "menko",
  "gubernur",
  "ketua",
];

export function normalizeEntityText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function bounded(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function unique(values: string[]): string[] {
  return [...new Set(values.map(normalizeEntityText).filter(Boolean))];
}

function inferEntityType(rawQuery: string, tokens: string[]): DynamicEntityType {
  if (tokens.some((token) => ORGANIZATION_MARKERS.has(token))) return "organization";
  if (tokens.some((token) => PLACE_MARKERS.has(token))) return "place";
  if (tokens.some((token) => PROGRAM_MARKERS.has(token))) return "program";

  const rawTokens = rawQuery.trim().split(/\s+/).filter(Boolean);
  const titleCaseTokens = rawTokens.filter((token) => /^\p{Lu}[\p{L}.\-']*$/u.test(token));
  if (tokens.length >= 2 && tokens.length <= 5 && titleCaseTokens.length === rawTokens.length) {
    return "person";
  }
  return "multi_word_phrase";
}

/**
 * Builds one entity from a whitespace-separated query. Commas, new lines, and
 * pipes remain the only separators for multiple independent search entities.
 */
export function buildDynamicEntityProfile(query: string): DynamicEntityProfile | null {
  if (/[\r\n,;|]/.test(query)) return null;
  const primaryPhrase = normalizeEntityText(query.replace(/^#+/, ""));
  const tokens = primaryPhrase.split(/\s+/).filter((token) => token.length >= 2);
  if (tokens.length < 2) return null;

  const entityType = inferEntityType(query, tokens);
  const nearPairs = tokens
    .slice(0, -1)
    .map((token, index) => [token, tokens[index + 1]!] as [string, string]);
  const initials = tokens.map((token) => token[0]).join("");
  const aliases = [
    ...(initials.length >= 2 ? [initials] : []),
    ...(tokens.length >= 3 ? [`${tokens[0]} ${tokens.at(-1)}`] : []),
    ...nearPairs.map(([left, right]) => `${left} ${right}`),
    ...(entityType === "person"
      ? PERSON_ALIAS_PREFIXES.map((prefix) => `${prefix} ${tokens[0]}`)
      : []),
  ];

  return {
    rawQuery: query.trim(),
    primaryPhrase,
    tokens,
    entityType,
    aliases: unique(aliases).filter((alias) => alias !== primaryPhrase),
    nearPairs,
  };
}

function containsPhrase(text: string, phrase: string): boolean {
  return ` ${text} `.includes(` ${phrase} `);
}

function containsNearPair(words: string[], left: string, right: string): boolean {
  for (let leftIndex = 0; leftIndex < words.length; leftIndex += 1) {
    if (words[leftIndex] !== left) continue;
    const maximumRightIndex = Math.min(words.length - 1, leftIndex + 4);
    for (let rightIndex = leftIndex + 1; rightIndex <= maximumRightIndex; rightIndex += 1) {
      if (words[rightIndex] === right) return true;
    }
  }
  return false;
}

export function scoreDynamicEntityCandidate(
  sourceText: string,
  profile: DynamicEntityProfile,
  engagementScore = 0,
  semanticHint = 0,
): DynamicEntityScore {
  const text = normalizeEntityText(sourceText);
  const words = text.split(/\s+/).filter(Boolean);
  const wordSet = new Set(words);
  const exact = containsPhrase(text, profile.primaryPhrase);
  const near = profile.nearPairs.some(([left, right]) => containsNearPair(words, left, right));
  const alias = profile.aliases.some((candidate) => containsPhrase(text, candidate));
  const matchedTokenCount = profile.tokens.filter((token) => wordSet.has(token)).length;
  const tokenCoverage = (matchedTokenCount / profile.tokens.length) * 100;
  const strongSemanticContext = semanticHint >= SEMANTIC_ACCEPTANCE_THRESHOLD;

  const entityMatching = exact
    ? 100
    : near
      ? 85
      : alias
        ? 75
        : strongSemanticContext
          ? 70
          : matchedTokenCount >= 2
            ? 60 + tokenCoverage * 0.25
            : matchedTokenCount === 1
              ? 20
              : 0;
  const lexicalSemantic = exact
    ? 100
    : near
      ? 85
      : alias
        ? 78
        : matchedTokenCount >= 2
          ? tokenCoverage
          : tokenCoverage * 0.65;
  const semanticContext = bounded(Math.max(lexicalSemantic, semanticHint));
  const captionRelevance = exact
    ? 100
    : near
      ? 85
      : alias
        ? 80
        : matchedTokenCount >= 2
          ? tokenCoverage
          : tokenCoverage * 0.5;
  const engagement = bounded(engagementScore);
  const finalScore = bounded(
    entityMatching * 0.4 + semanticContext * 0.3 + captionRelevance * 0.2 + engagement * 0.1,
  );
  const acceptedByEntity =
    exact || near || alias || matchedTokenCount >= 2 || strongSemanticContext;
  const accepted = acceptedByEntity && finalScore >= DYNAMIC_ENTITY_SCORE_THRESHOLD;
  const matchType: DynamicEntityMatchType = exact
    ? "exact_phrase"
    : near
      ? "near_phrase"
      : alias
        ? "alias"
        : strongSemanticContext
          ? "semantic_context"
          : matchedTokenCount >= 2
            ? "multi_token"
            : matchedTokenCount === 1
              ? "single_token"
              : "none";

  return {
    accepted,
    matchType,
    matchedTokenCount,
    entityMatching: Math.round(entityMatching * 100) / 100,
    semanticContext: Math.round(semanticContext * 100) / 100,
    captionRelevance: Math.round(captionRelevance * 100) / 100,
    engagement: Math.round(engagement * 100) / 100,
    finalScore: Math.round(finalScore * 100) / 100,
  };
}
