import type { SourcePlatform } from "@sios/engine-contracts";

export type SearchRelevanceMode = "strict" | "broad";

export function normalizeRelevanceMode(value: unknown): SearchRelevanceMode {
  return value === "broad" || value === "general" ? "broad" : "strict";
}

function cleanBooleanSyntax(value: string): string {
  return value
    .replace(/-\w+:[^\s)]+/gi, " ")
    .replace(/\b(?:AND|OR|NOT)\b/gi, " ")
    .replace(/[()]/g, " ")
    .replace(/["\u201c\u201d]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function focusedSocialQuery(value: string): string {
  const phrases = [...value.matchAll(/["\u201c\u201d]([^"\u201c\u201d]{2,100})["\u201c\u201d]/g)]
    .map((match) => cleanBooleanSyntax(match[1] ?? ""))
    .filter(Boolean);
  if (phrases.length === 0) return cleanBooleanSyntax(value).slice(0, 160);

  const selected: string[] = [];
  const knownTokens = new Set<string>();
  for (const phrase of phrases) {
    const tokens = phrase
      .toLocaleLowerCase()
      .split(/\s+/)
      .filter((token) => token.length >= 3);
    const addsContext = tokens.some((token) => !knownTokens.has(token));
    if (!addsContext && selected.length > 0) continue;
    selected.push(phrase);
    tokens.forEach((token) => knownTokens.add(token));
    if (selected.length >= 4 || selected.join(" ").length >= 120) break;
  }
  return selected.join(" ").slice(0, 160);
}

export function normalizePlatformSearchQuery(
  platform: SourcePlatform,
  rawQuery: string,
  searchType: "keyword" | "hashtag" = "keyword",
): string {
  const trimmed = rawQuery.trim();
  if (!trimmed) return "";

  if (platform === "twitter") {
    return searchType === "hashtag"
      ? `#${trimmed.replace(/^#+/, "").replace(/\s+/g, "")}`
      : trimmed;
  }

  const normalized =
    platform === "instagram" || platform === "tiktok"
      ? focusedSocialQuery(trimmed)
      : cleanBooleanSyntax(trimmed);
  if (searchType === "hashtag") {
    return normalized.replace(/^#+/, "").replace(/[^a-zA-Z0-9_]+/g, "");
  }
  return normalized;
}
