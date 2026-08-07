import { latestUniqueDatasetPosts } from "./dataset-post-deduplication";

function post(input: Partial<ReturnType<typeof basePost>> = {}) {
  return { ...basePost(), ...input };
}

function basePost() {
  return {
    id: "old",
    platform: "twitter",
    externalId: "111",
    sourceUrl: "https://twitter.com/media/status/111?s=20",
    normalizedUrl: null,
    duplicateOfId: null,
    updatedAt: new Date("2026-08-05T10:00:00.000Z"),
    likeCount: BigInt(10),
    commentCount: BigInt(2),
    viewCount: BigInt(100),
    shareCount: BigInt(1),
  };
}

describe("latestUniqueDatasetPosts", () => {
  it("keeps only the newest canonical post and its latest engagement", () => {
    const result = latestUniqueDatasetPosts([
      post(),
      post({
        id: "new",
        externalId: "different-upstream-id",
        sourceUrl: "https://x.com/media/status/111?utm_source=test",
        updatedAt: new Date("2026-08-06T10:00:00.000Z"),
        likeCount: BigInt(25),
        commentCount: BigInt(8),
        viewCount: BigInt(250),
        shareCount: BigInt(4),
      }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "new",
      likeCount: BigInt(25),
      commentCount: BigInt(8),
      viewCount: BigInt(250),
      shareCount: BigInt(4),
    });
  });

  it("keeps equivalent content from different platforms separate", () => {
    const result = latestUniqueDatasetPosts([
      post(),
      post({
        platform: "instagram",
        externalId: "111",
        sourceUrl: "https://instagram.com/p/111",
      }),
    ]);

    expect(result).toHaveLength(2);
  });
});
