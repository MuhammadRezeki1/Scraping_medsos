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
  return [
    ...new Set(
      keyword
        .split(",")
        .map(normalizeIssueText)
        .filter((value) => value.length >= 2),
    ),
  ].slice(0, Math.max(1, maximum));
}

export function issueSearchQueryVariant(keyword: string, attempt = 0): string | undefined {
  const variants = issueSearchQueryVariants(keyword);
  if (variants.length === 0) return undefined;
  const index = Math.max(0, Math.trunc(attempt)) % variants.length;
  return variants[index];
}

function normalizeIssueText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
