import { selectComments } from "./comment-selection";

describe("comment selection strategy", () => {
  it("uses the default representative strategy to rank the final selection", () => {
    const result = selectComments(
      [
        { id: "viral", username: "viral", text: "Topik lain yang sangat ramai", likes: 10_000 },
        {
          id: "relevant",
          username: "verified",
          text: "Mahfud MD memberi penjelasan kebijakan",
          likes: 50,
          replies: 20,
          verified: true,
          creator_reply: true,
        },
      ],
      { keyword: "Mahfud MD", maxCandidates: 100 },
    );

    expect(result.strategy).toBe("representative");
    expect(result.selected[0]?.externalId).toBe("relevant");
  });

  it("uses the selected engagement or latest-activity formula for the final selection", () => {
    const records = [
      {
        id: "popular",
        text: "Komentar populer tentang kebijakan",
        likes: 1_000,
        replies: 100,
        created_at: "2026-07-01T00:00:00.000Z",
      },
      {
        id: "latest",
        text: "Komentar terbaru tentang kebijakan",
        likes: 2,
        replies: 1,
        created_at: new Date().toISOString(),
      },
    ];

    expect(selectComments(records, { strategy: "top_engagement" }).selected[0]?.externalId).toBe(
      "popular",
    );
    expect(selectComments(records, { strategy: "latest_activity" }).selected[0]?.externalId).toBe(
      "latest",
    );
  });

  it("removes empty, emoji-only, spam, and duplicate comments", () => {
    const result = selectComments([
      { id: "empty", text: "" },
      { id: "emoji", text: "🔥🔥🔥" },
      { id: "spam", text: "promo cuan klik https://spam.example" },
      { author: "publik", text: "Kebijakan ini perlu dievaluasi", likes: 1 },
      { author: "publik", text: "Kebijakan ini perlu dievaluasi", likes: 1 },
    ]);

    expect(result.validCandidateCount).toBe(1);
    expect(result.invalidCandidateCount).toBe(3);
    expect(result.duplicateCandidateCount).toBe(1);
    expect(result.selected).toHaveLength(1);
  });

  it("caps candidates internally at 200 and never returns the full pool to AI", () => {
    const records = Array.from({ length: 450 }, (_, index) => ({
      id: `comment-${index}`,
      author: `user-${index}`,
      text: `Komentar valid nomor ${index}`,
      likes: index,
    }));
    const result = selectComments(records, { maxCandidates: 999, selectedLimit: 10 });

    expect(result.candidateCount).toBe(200);
    expect(result.validCandidateCount).toBe(200);
    expect(result.selected).toHaveLength(10);
  });

  it("returns up to 50 comments in strict like-descending order", () => {
    const records = Array.from({ length: 75 }, (_, index) => ({
      id: `comment-${index}`,
      text: `Komentar valid nomor ${index}`,
      likes: index + 1,
      replies: index === 0 ? 10_000 : 0,
    }));

    const result = selectComments(records, {
      strategy: "top_engagement",
      maxCandidates: 200,
      selectedLimit: 50,
    });

    expect(result.selected).toHaveLength(50);
    expect(result.selected.map((comment) => comment.likes)).toEqual(
      Array.from({ length: 50 }, (_, index) => 75 - index),
    );
  });

  it("keeps zero-like and unavailable-like comments valid but excludes them from Top Comment", () => {
    const result = selectComments(
      [
        ...Array.from({ length: 90 }, (_, index) => ({
          id: `positive-${index}`,
          text: `Komentar positif ${index}`,
          likes: index + 1,
        })),
        ...Array.from({ length: 5 }, (_, index) => ({
          id: `zero-${index}`,
          text: `Komentar nol ${index}`,
          likes: 0,
        })),
        ...Array.from({ length: 5 }, (_, index) => ({
          id: `unknown-${index}`,
          text: `Komentar tanpa metrik ${index}`,
          likes: null,
        })),
      ],
      { strategy: "top_engagement", maxCandidates: 100, selectedLimit: 10 },
    );

    expect(result.validCandidateCount).toBe(100);
    expect(result.selected).toHaveLength(10);
    expect(result.selected.every((comment) => comment.likes > 0)).toBe(true);
    expect(result.selected.map((comment) => comment.likes)).toEqual([
      90, 89, 88, 87, 86, 85, 84, 83, 82, 81,
    ]);
  });

  it("returns no Top Comment when every valid comment has zero likes", () => {
    const result = selectComments(
      Array.from({ length: 100 }, (_, index) => ({
        id: `zero-${index}`,
        text: `Komentar valid tanpa like ${index}`,
        likes: 0,
      })),
      { strategy: "top_engagement", maxCandidates: 100, selectedLimit: 10 },
    );

    expect(result.validCandidateCount).toBe(100);
    expect(result.selected).toHaveLength(0);
  });

  it("breaks engagement ties by replies, newest timestamp, then comment id ascending", () => {
    const result = selectComments(
      [
        {
          id: "z",
          text: "Komentar z valid",
          likes: 10,
          replies: 3,
          created_at: "2026-08-09T01:00:00Z",
        },
        {
          id: "b",
          text: "Komentar b valid",
          likes: 10,
          replies: 4,
          created_at: "2026-08-09T01:00:00Z",
        },
        {
          id: "a",
          text: "Komentar a valid",
          likes: 10,
          replies: 4,
          created_at: "2026-08-09T01:00:00Z",
        },
        {
          id: "new",
          text: "Komentar baru valid",
          likes: 10,
          replies: 4,
          created_at: "2026-08-10T01:00:00Z",
        },
      ],
      { strategy: "top_engagement", selectedLimit: 10 },
    );

    expect(result.selected.map((comment) => comment.externalId)).toEqual(["new", "a", "b", "z"]);
  });

  it("retains all five ranked category outputs", () => {
    const result = selectComments(
      [
        { id: "top", text: "Mahfud MD sangat populer", likes: 900, replies: 40 },
        {
          id: "narrative",
          text: "Namun narasi kebijakan Mahfud MD perlu ditelusuri",
          replies: 80,
          thread_depth: 4,
        },
        { id: "contrarian", text: "Saya tidak setuju kebijakan Mahfud MD", likes: 20 },
        { id: "influential", text: "Penjelasan resmi Mahfud MD", verified: true, likes: 30 },
      ],
      { strategy: "deep_investigation", keyword: "Mahfud MD" },
    );

    expect(Object.keys(result.groups).sort()).toEqual(
      ["contrarian", "influential", "narrative", "representative", "top"].sort(),
    );
    expect(result.groups.top.length).toBeGreaterThan(0);
    expect(result.groups.representative.length).toBeGreaterThan(0);
    expect(result.groups.narrative.length).toBeGreaterThan(0);
    expect(result.groups.contrarian.length).toBeGreaterThan(0);
    expect(result.groups.influential.length).toBeGreaterThan(0);
  });
});
