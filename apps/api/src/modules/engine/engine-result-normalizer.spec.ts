import {
  engineResultRecords,
  hasExplicitLookbackWindow,
  normalizeEngineResult,
} from "./engine-result-normalizer";

describe("engine result normalizer", () => {
  it("recognizes only supported explicit lookback windows", () => {
    expect(
      hasExplicitLookbackWindow({
        params: { lookback_days: 7 },
      }),
    ).toBe(true);
    expect(
      hasExplicitLookbackWindow({
        params: { days: 30 },
      }),
    ).toBe(true);
    expect(
      hasExplicitLookbackWindow({
        params: { lookback_days: 90 },
      }),
    ).toBe(false);
  });

  it("counts nested Instagram posts instead of the outer result envelope", () => {
    const payload = {
      records: 1,
      result: [{ item: { posts: [{ post_id: "1" }, { post_id: "2" }] } }],
    };
    const normalized = normalizeEngineResult(payload, {
      params: { max_posts: 5 },
    });
    expect(engineResultRecords(normalized)).toBe(2);
    expect(normalized).toMatchObject({ records: 2 });
  });

  it("caps Twitter result arrays to the requested limit", () => {
    const payload = {
      records: 3,
      result: [
        { tweet_id: "1", content: "one" },
        { tweet_id: "2", content: "two" },
        { tweet_id: "3", content: "three" },
      ],
    };
    const normalized = normalizeEngineResult(payload, {
      params: { limit: 2 },
    }) as { records: number; result: unknown[] };
    expect(normalized.records).toBe(2);
    expect(normalized.result).toHaveLength(2);
  });

  it("counts and caps object-based TikTok and Facebook collections", () => {
    const payload = {
      result: {
        posts: [
          { video_id: "1", description: "one" },
          { video_id: "2", description: "two" },
          { video_id: "3", description: "three" },
        ],
        total_fetched: 3,
      },
    };
    const normalized = normalizeEngineResult(payload, {
      params: { max_posts: 2 },
    }) as { records: number; result: { posts: unknown[]; total_fetched: number } };
    expect(normalized.records).toBe(2);
    expect(normalized.result.posts).toHaveLength(2);
    expect(normalized.result.total_fetched).toBe(2);
  });

  it("reports an empty technical payload as zero records", () => {
    expect(
      engineResultRecords({
        records: 0,
        result: { scraped_at: "2026-07-25T00:00:00Z" },
      }),
    ).toBe(0);
  });

  it("removes dated content outside the selected lookback while retaining undated sources", () => {
    const recentDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1_000).toISOString();
    const normalized = normalizeEngineResult(
      {
        records: 3,
        result: [
          { tweet_id: "old", content: "old", created_at: "2014-01-01T00:00:00Z" },
          { tweet_id: "recent", content: "recent", created_at: recentDate },
          { tweet_id: "undated", content: "undated" },
        ],
      },
      { params: { limit: 10, lookback_days: 7 } },
    ) as {
      records: number;
      result: Array<{ tweet_id: string }>;
      dateWindow: { lookbackDays: number };
    };

    expect(normalized.records).toBe(2);
    expect(normalized.result.map((item) => item.tweet_id)).toEqual(["recent", "undated"]);
    expect(normalized.dateWindow.lookbackDays).toBe(7);
  });

  it("caps News article collections with max_articles", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          articles: [
            { title: "one", url: "https://example.com/1" },
            { title: "two", url: "https://example.com/2" },
          ],
        },
      },
      { params: { max_articles: 1 } },
    ) as { records: number; result: { articles: unknown[] } };

    expect(normalized.records).toBe(1);
    expect(normalized.result.articles).toHaveLength(1);
  });

  it("counts and caps nested comment collections with max_comments", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          video_id: "video-1",
          description: "post caption",
          comments: [
            { id: "comment-1", text: "first", like_count: 12 },
            { id: "comment-2", text: "second", like_count: 8 },
            { id: "comment-3", text: "third", like_count: 3 },
          ],
        },
      },
      { params: { max_comments: 2 } },
    ) as { records: number; result: { comments: unknown[] } };

    expect(normalized.records).toBe(2);
    expect(normalized.result.comments).toHaveLength(2);
  });
});
