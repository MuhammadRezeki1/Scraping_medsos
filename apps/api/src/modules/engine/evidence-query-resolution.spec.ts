import {
  evidenceQueryAcronym,
  normalizeEvidenceQuery,
  resolveEvidenceQuery,
} from "./evidence-query-resolution";

describe("evidence-first query resolution", () => {
  it("derives only bounded multi-word query acronyms", () => {
    expect(evidenceQueryAcronym("Makanan Bergizi Gratis")).toBe("mbg");
    expect(evidenceQueryAcronym("Purbaya")).toBeNull();
    expect(evidenceQueryAcronym("Menteri Keuangan")).toBeNull();
  });

  const supportedPosts = (entity: string) =>
    ["media_a", "media_b", "warga_c"].map((authorUsername, index) => ({
      id: `post-${index}`,
      platform: index === 0 ? "instagram" : index === 1 ? "tiktok" : "twitter",
      authorUsername,
      text: `${entity} menghadiri agenda nasional hari ini`,
      likes: index === 2 ? 0 : 12,
    }));

  it.each([
    ["Mayor Teddy", "mayor teddy"],
    [" mayor   teddy ", "mayor teddy"],
    ["#MayorTeddy", "mayor teddy"],
    ["mayorteddy", "mayorteddy"],
  ])("normalizes %s deterministically as %s", (input, expected) => {
    expect(normalizeEvidenceQuery(input)).toBe(expected);
  });

  it.each([
    ["mayor tedy", "mayor teddy"],
    ["gibran rakabumng", "gibran rakabuming"],
  ])("resolves typo %s only after repeated evidence confirms %s", (query, expected) => {
    const result = resolveEvidenceQuery(query, supportedPosts(expected));

    expect(result.state).toBe("secondary");
    expect(result.activeVariants).toContain(expected);
    expect(result.accepted).toHaveLength(3);
    expect(result.candidates[0]).toEqual(
      expect.objectContaining({ value: expected, confidence: expect.any(Number), supportCount: 3 }),
    );
  });

  it("keeps a one-token ambiguous query unresolved", () => {
    const result = resolveEvidenceQuery("teddy", [
      { id: "1", authorUsername: "toyshop", text: "boneka teddy untuk anak" },
      { id: "2", authorUsername: "news", text: "Mayor Teddy menghadiri rapat" },
    ]);

    expect(result.state).toBe("unresolved");
    expect(result.resolvedEntity).toBeNull();
    expect(result.activeVariants).toEqual(["teddy"]);
  });

  it("accepts supported role aliases but rejects a bare shared token", () => {
    const result = resolveEvidenceQuery("Mayor Teddy", [
      { id: "exact", authorUsername: "setkab", text: "Mayor Teddy menghadiri rapat" },
      { id: "alias-1", authorUsername: "media-a", text: "Seskab Teddy memimpin rapat" },
      { id: "alias-2", authorUsername: "media-b", text: "Seskab Teddy memberi keterangan" },
      { id: "alias-3", authorUsername: "media-c", text: "Seskab Teddy mendampingi Presiden" },
      { id: "noise", authorUsername: "fan", text: "Teddy tampil dalam konser malam ini" },
    ]);

    expect(result.activeVariants).toContain("seskab teddy");
    expect(result.accepted.map((item) => item.id)).toEqual([
      "exact",
      "alias-1",
      "alias-2",
      "alias-3",
    ]);
    expect(result.accepted.find((item) => item.id === "alias-1")).toMatchObject({
      entity_match_type: "evidence_resolved_entity",
      entity_match_accepted: true,
      entity_matching_score: expect.any(Number),
    });
  });

  it("accepts a direct role alias without accepting adjacent numeric headline text", () => {
    const result = resolveEvidenceQuery("Mayor Teddy", [
      {
        id: "official-article",
        authorUsername: "kompascom",
        text: "Seskab Teddy: 43.000 anak kini bersekolah di Sekolah Rakyat",
      },
    ]);

    expect(result.activeVariants).toContain("seskab teddy");
    expect(result.activeVariants).not.toContain("teddy 43");
    expect(result.accepted).toEqual([
      expect.objectContaining({
        id: "official-article",
        matched_entity: "seskab teddy",
        entity_match_accepted: true,
      }),
    ]);
  });

  it("rejects unrelated high-engagement posts and keeps relevant low-engagement posts", () => {
    const result = resolveEvidenceQuery("anggaran pendidikan", [
      {
        id: "viral-unrelated",
        authorUsername: "viral",
        text: "Konser akhir pekan paling meriah",
        views: 9_000_000,
      },
      {
        id: "relevant-low",
        authorUsername: "peneliti",
        text: "Anggaran pendidikan perlu diawasi publik",
        views: 0,
      },
    ]);

    expect(result.accepted.map((item) => item.id)).toEqual(["relevant-low"]);
    expect(result.accepted[0]?.query_resolution).toEqual(
      expect.objectContaining({ engagement_used_for_relevance: false }),
    );
  });

  it("accepts an evidence-backed acronym for a multi-word issue", () => {
    const result = resolveEvidenceQuery("Makanan Bergizi Gratis", [
      { id: "1", source: "Kompas.com", title: "Evaluasi program MBG terus berjalan" },
      { id: "2", source: "Tempo.co", title: "Pengawasan dapur MBG diperketat" },
      { id: "3", source: "ANTARA News", title: "BGN memperbarui tata kelola MBG" },
      { id: "noise", source: "Media Lain", title: "Agenda olahraga nasional" },
    ]);

    expect(result.activeVariants).toContain("mbg");
    expect(result.accepted.map((item) => item.id)).toEqual(["1", "2", "3"]);
    expect(result.candidates).toContainEqual(
      expect.objectContaining({
        value: "mbg",
        supportCount: 3,
        distinctAuthors: 3,
        discoveredFrom: ["query_acronym"],
      }),
    );
  });

  it("does not promote an acronym from a single coincidental mention", () => {
    const result = resolveEvidenceQuery("Makanan Bergizi Gratis", [
      { id: "1", source: "Media A", title: "Perusahaan MBG menggelar rapat" },
      { id: "2", source: "Media B", title: "Agenda olahraga nasional" },
    ]);

    expect(result.activeVariants).not.toContain("mbg");
    expect(result.accepted).toHaveLength(0);
  });

  it("deduplicates by stable identity and does not fill the requested pool", () => {
    const result = resolveEvidenceQuery("tni", [
      { id: "same", text: "TNI menjalankan latihan", authorUsername: "a" },
      { id: "same", text: "TNI menjalankan latihan", authorUsername: "a" },
      { id: "irrelevant", text: "Pertandingan sepak bola", authorUsername: "b" },
    ]);

    expect(result.accepted).toHaveLength(1);
    expect(result.observability.duplicateCount).toBe(1);
    expect(result.observability.rejectedCount).toBe(1);
  });
});
