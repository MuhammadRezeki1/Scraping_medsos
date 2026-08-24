import {
  humanizeCompactSearchQuery,
  normalizePlatformSearchQuery,
  normalizeRelevanceMode,
} from "./engine-search-query";

describe("engine search query normalization", () => {
  it("preserves Twitter boolean queries", () => {
    const query =
      '"Andi Amran Sulaiman" ("pabrik gula" OR "pabrik gula rafinasi") -filter:retweets';
    expect(normalizePlatformSearchQuery("twitter", query)).toBe(query);
  });

  it("preserves News aliases as separate boolean phrases", () => {
    const query =
      '"mayor teddy" OR "teddy indra wijaya" OR "sekretaris kabinet teddy" OR "seskab teddy"';
    expect(normalizePlatformSearchQuery("news", query)).toBe(query);
  });

  it("turns Twitter boolean syntax into a focused Instagram/TikTok query", () => {
    const query =
      '"Andi Amran Sulaiman" ("pabrik gula" OR "pabrik gula rafinasi") ("wajib memiliki kebun tebu" OR "kewajiban kebun tebu") -filter:retweets';
    expect(normalizePlatformSearchQuery("instagram", query)).toBe(
      "Andi Amran Sulaiman pabrik gula pabrik gula rafinasi wajib memiliki kebun tebu",
    );
    expect(normalizePlatformSearchQuery("tiktok", query)).not.toContain("filter:retweets");
  });

  it("normalizes multi-word hashtags and general aliases", () => {
    expect(normalizePlatformSearchQuery("instagram", "Mentan Amran Tebu", "hashtag")).toBe(
      "mentanamrantebu",
    );
    expect(normalizePlatformSearchQuery("instagram", "Prabowo Subianto", "hashtag")).toBe(
      "prabowosubianto",
    );
    expect(normalizePlatformSearchQuery("instagram", "karhutla riau", "hashtag")).toBe(
      "karhutlariau",
    );
    expect(normalizeRelevanceMode("general")).toBe("broad");
    expect(normalizeRelevanceMode("unknown")).toBe("strict");
  });

  it("repairs compact person names while preserving normal phrases", () => {
    expect(humanizeCompactSearchQuery("MahfudMd")).toBe("Mahfud Md");
    expect(humanizeCompactSearchQuery("PrabowoSubianto")).toBe("Prabowo Subianto");
    expect(humanizeCompactSearchQuery("Bahlil Lahadalia")).toBe("Bahlil Lahadalia");
  });

  it.each([
    "Amran Sulaiman",
    "Amran kebun tebu",
    '"Andi Amran Sulaiman" ("pabrik gula" OR "pabrik gula rafinasi") ("wajib memiliki kebun tebu" OR "kewajiban kebun tebu" OR "kebun tebu sendiri") -filter:retweets',
    "Mentan Amran",
    '(Mentan OR "Menteri Pertanian") ("pabrik gula" OR "pabrik gula rafinasi") ("wajib memiliki kebun tebu" OR "kewajiban kebun tebu") -filter:retweets',
    "pabrik gula",
    "pabrik gula wajib",
    '"Mentan Amran" "pabrik gula" "kebun tebu sendiri" -filter:retweets',
    "pabrik rafinasi",
    "kebun tebu sendiri",
  ])("normalizes the requested test query safely for social engines: %s", (query) => {
    for (const platform of ["instagram", "tiktok"] as const) {
      const normalized = normalizePlatformSearchQuery(platform, query);
      expect(normalized).not.toMatch(/\b(?:OR|AND|NOT)\b|filter:retweets|[()]/i);
      expect(normalized.length).toBeGreaterThan(1);
      expect(normalized.length).toBeLessThanOrEqual(160);
    }
    expect(normalizePlatformSearchQuery("twitter", query)).toBe(query);
  });
});
