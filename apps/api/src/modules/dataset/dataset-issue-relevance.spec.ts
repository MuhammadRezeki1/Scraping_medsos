import {
  issueSearchQueryVariant,
  issueSearchQueryVariants,
  issueSourceFetchLimit,
  matchesIssueTermGroups,
} from "./dataset-issue-relevance";

describe("dataset issue relevance", () => {
  it("requires one exact phrase from every issue term group", () => {
    const groups = [
      ["tukin", "tunjangan kinerja"],
      ["tni", "tentara nasional indonesia"],
    ];

    expect(matchesIssueTermGroups("Kenaikan tukin TNI diumumkan pemerintah", groups)).toBe(true);
    expect(
      matchesIssueTermGroups("Tunjangan kinerja Tentara Nasional Indonesia naik", groups),
    ).toBe(true);
    expect(matchesIssueTermGroups("TNI mengikuti latihan gabungan", groups)).toBe(false);
    expect(matchesIssueTermGroups("Kontinuitas program tunjangan dibahas", groups)).toBe(false);
  });

  it("overfetches a bounded result pool for deduplication and validation", () => {
    expect(issueSourceFetchLimit(1)).toBe(20);
    expect(issueSourceFetchLimit(9)).toBe(36);
    expect(issueSourceFetchLimit(40)).toBe(100);
  });

  it("keeps a phrase separated by spaces as one keyword", () => {
    expect(issueSearchQueryVariants("Lembah Anai Longsor")).toEqual(["lembah anai longsor"]);
  });

  it("uses commas, and only commas, to separate keywords", () => {
    expect(issueSearchQueryVariants("Luhut Binsar Panjaitan, Hilirisasi Nikel")).toEqual([
      "luhut binsar panjaitan",
      "hilirisasi nikel",
    ]);
  });

  it("reuses a single keyword on a later platform refill attempt", () => {
    expect(issueSearchQueryVariant("Purbaya", 0)).toBe("purbaya");
    expect(issueSearchQueryVariant("Purbaya", 1)).toBe("purbaya");
    expect(issueSearchQueryVariant("Purbaya", 3)).toBe("purbaya");
  });

  it("cycles multiple comma-separated keyword variants", () => {
    expect(issueSearchQueryVariant("Purbaya, Menteri Keuangan", 2)).toBe("purbaya");
  });
});
