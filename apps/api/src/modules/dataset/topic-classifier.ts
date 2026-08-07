import { deterministicExpansions } from "./master-topics";

export interface TopicCandidate {
  id: string;
  name: string;
  category: string;
  priority?: number;
  trending?: boolean;
}

export interface TopicMatch<T extends TopicCandidate> {
  topic: T;
  score: number;
  term: string;
}

export function matchMasterTopic<T extends TopicCandidate>(
  text: string,
  topics: T[],
): TopicMatch<T> | null {
  const haystack = ` ${normalize(text)} `;
  if (haystack.trim().length < 4) return null;
  const matches: Array<TopicMatch<T>> = [];

  for (const topic of topics) {
    const terms = [...new Set([topic.name, ...deterministicExpansions(topic.name)])];
    for (const rawTerm of terms) {
      const term = normalize(rawTerm);
      if (term.length < 3 || !haystack.includes(` ${term} `)) continue;
      const wordCount = term.split(" ").length;
      const genericModifier = /\b(?:indonesia|pemerintah|terbaru)\b/.test(term);
      const score =
        20 +
        wordCount * 12 +
        Math.min(term.length, 40) +
        (term === normalize(topic.name) ? 15 : 0) +
        (genericModifier ? -18 : 0) +
        (topic.trending ? 3 : 0) +
        Math.max(0, Math.min(topic.priority ?? 0, 5));
      matches.push({ topic, score, term: rawTerm });
    }
  }

  matches.sort(
    (left, right) =>
      right.score - left.score ||
      right.term.length - left.term.length ||
      left.topic.name.localeCompare(right.topic.name),
  );
  return matches[0] ?? null;
}

export function fallbackMasterTopicName(text: string): string {
  const value = normalize(text);
  const rules: Array<{ pattern: RegExp; topic: string }> = [
    {
      pattern: /\b(?:bjorka|hacker|peretas|peretasan|siber|kebocoran data|data bocor)\b/,
      topic: "Siber",
    },
    {
      pattern: /\b(?:pertamina|bbm|bahan bakar|minyak|energi)\b/,
      topic: "Energi",
    },
    {
      pattern: /\b(?:longsor|banjir|gempa|cuaca|bencana|karhutla)\b/,
      topic: "Lingkungan",
    },
  ];
  return rules.find((rule) => rule.pattern.test(value))?.topic ?? "Sosial";
}

function normalize(value: string): string {
  return value
    .toLocaleLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
