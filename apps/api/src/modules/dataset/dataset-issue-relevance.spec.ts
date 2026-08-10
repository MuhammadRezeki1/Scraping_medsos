import {
  issueNewsSearchQueryVariant,
  issueNewsSearchTerms,
  issueSearchQueryVariant,
  issueSearchQueryVariants,
  issueSourceFetchLimit,
  matchesIssueTermGroups,
  nextIssueSourcePlatform,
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

  it("adds a canonical location phrase without removing the user's phrase", () => {
    expect(issueSearchQueryVariants("Sekolah Jaksel")).toEqual([
      "sekolah jaksel",
      "sekolah jakarta selatan",
    ]);
    expect(issueSearchQueryVariant("Sekolah Jaksel", 3)).toBe("sekolah jakarta selatan");
  });

  it("expands a public figure alias only for News discovery", () => {
    expect(issueNewsSearchTerms("Mayor Teddy")).toEqual([
      "mayor teddy",
      "teddy indra wijaya",
      "teddy indra",
      "sekretaris kabinet teddy",
      "seskab teddy",
    ]);
    expect(issueSearchQueryVariants("Mayor Teddy")).toEqual(["mayor teddy"]);
  });

  it("builds bounded rotating News boolean queries from deterministic aliases", () => {
    expect(issueNewsSearchQueryVariant("Mayor Teddy", [], 0)).toBe(
      '"mayor teddy" OR "teddy indra wijaya" OR "teddy indra" OR "sekretaris kabinet teddy"',
    );
    expect(issueNewsSearchQueryVariant("Mayor Teddy", [], 1)).toBe(
      '"seskab teddy" OR "mayor teddy" OR "teddy indra wijaya" OR "teddy indra"',
    );
  });

  it("includes safe AI recommendation terms in News discovery", () => {
    expect(issueNewsSearchTerms("Luhut Binsar Panjaitan", ["Menko Marves Luhut"])).toEqual([
      "luhut binsar panjaitan",
      "menko marves luhut",
    ]);
  });

  it("rotates source platforms instead of dispatching them concurrently", () => {
    const platforms = ["instagram", "tiktok", "twitter", "news"] as const;
    const deficits = { instagram: 5, tiktok: 5, twitter: 5, news: 5 };

    expect(nextIssueSourcePlatform(platforms, deficits)).toBe("instagram");
    expect(nextIssueSourcePlatform(platforms, deficits, { instagram: 1 })).toBe("tiktok");
    expect(nextIssueSourcePlatform(platforms, { news: 5 }, { news: 3 })).toBe("news");
  });
});
