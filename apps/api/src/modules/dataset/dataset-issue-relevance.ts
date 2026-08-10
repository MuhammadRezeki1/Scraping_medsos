export function matchesIssueTermGroups(text: string, groups: string[][]): boolean {
  if (groups.length === 0) return true;
  const searchable = ` ${normalizeIssueText(text)} `;
  return groups.every((group) =>
    group.some((term) => {
      const normalized = normalizeIssueText(term);
      return normalized.length > 0 && searchable.includes(` ${normalized} `);
    }),
  );
}

export function issueSourceFetchLimit(deficit: number): number {
  return Math.min(100, Math.max(20, Math.ceil(deficit) * 4));
}

export function issueSearchQueryVariants(keyword: string, maximum = 8): string[] {
  // Spasi adalah bagian dari satu frasa; hanya koma yang memisahkan keyword.
  const variants = keyword
    .split(",")
    .map(normalizeIssueText)
    .filter((value) => value.length >= 2)
    .flatMap((value) => {
      const canonical = expandIndonesianLocationAbbreviations(value);
      return canonical === value ? [value] : [value, canonical];
    });
  return [...new Set(variants)].slice(0, Math.max(1, maximum));
}

export function issueSearchQueryVariant(keyword: string, attempt = 0): string | undefined {
  const variants = issueSearchQueryVariants(keyword);
  if (variants.length === 0) return undefined;
  const index = Math.max(0, Math.trunc(attempt)) % variants.length;
  return variants[index];
}

const ISSUE_NEWS_ENTITY_ALIASES: ReadonlyArray<{
  triggers: readonly string[];
  aliases: readonly string[];
}> = [
  {
    triggers: [
      "mayor teddy",
      "teddy indra",
      "teddy indra wijaya",
      "sekretaris kabinet teddy",
      "seskab teddy",
    ],
    aliases: [
      "mayor teddy",
      "teddy indra wijaya",
      "teddy indra",
      "sekretaris kabinet teddy",
      "seskab teddy",
    ],
  },
  {
    triggers: [
      "purbaya",
      "purbaya yudhi sadewa",
      "menteri keuangan purbaya",
      "menkeu purbaya",
    ],
    aliases: [
      "purbaya",
      "purbaya yudhi sadewa",
      "menteri keuangan purbaya",
      "menkeu purbaya",
    ],
  },
];

export function issueNewsSearchTerms(
  keyword: string,
  expandedTerms: string[] = [],
  maximum = 8,
): string[] {
  const baseTerms = issueSearchQueryVariants(keyword, maximum);
  const recommendationTerms = expandedTerms.flatMap((term) =>
    issueSearchQueryVariants(term, maximum),
  );
  const seeds = [...baseTerms, ...recommendationTerms];
  const aliases = ISSUE_NEWS_ENTITY_ALIASES.filter(({ triggers }) =>
    triggers.some((trigger) => seeds.includes(trigger)),
  ).flatMap((entry) => entry.aliases);

  return [...new Set([...baseTerms, ...aliases, ...recommendationTerms])].slice(
    0,
    Math.max(1, maximum),
  );
}

export function issueNewsSearchQueryVariant(
  keyword: string,
  expandedTerms: string[] = [],
  attempt = 0,
  termsPerQuery = 4,
): string | undefined {
  const terms = issueNewsSearchTerms(keyword, expandedTerms);
  if (terms.length === 0) return undefined;
  if (terms.length === 1) return terms[0];

  const querySize = Math.max(1, Math.min(terms.length, Math.trunc(termsPerQuery)));
  const offset = (Math.max(0, Math.trunc(attempt)) * querySize) % terms.length;
  const selected = Array.from(
    { length: querySize },
    (_, index) => terms[(offset + index) % terms.length]!,
  );
  return selected.map((term) => `"${term.replace(/"/g, " ").trim()}"`).join(" OR ");
}

export function nextIssueSourcePlatform<TPlatform extends string>(
  platformOrder: readonly TPlatform[],
  deficits: Partial<Record<TPlatform, number>>,
  attempts: Partial<Record<TPlatform, number>> = {},
): TPlatform | undefined {
  return platformOrder
    .filter((platform) => (deficits[platform] ?? 0) > 0)
    .sort((left, right) => {
      const attemptDifference = (attempts[left] ?? 0) - (attempts[right] ?? 0);
      return attemptDifference !== 0
        ? attemptDifference
        : platformOrder.indexOf(left) - platformOrder.indexOf(right);
    })[0];
}

function expandIndonesianLocationAbbreviations(value: string): string {
  const aliases: Record<string, string> = {
    jakbar: "jakarta barat",
    jakpus: "jakarta pusat",
    jaksel: "jakarta selatan",
    jaktim: "jakarta timur",
    jakut: "jakarta utara",
  };
  return value
    .split(" ")
    .map((token) => aliases[token] ?? token)
    .join(" ");
}

function normalizeIssueText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
