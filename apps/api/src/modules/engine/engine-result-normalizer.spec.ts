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
    expect(
      hasExplicitLookbackWindow({
        params: { date_from: "2026-07-01", date_to: "2026-07-15" },
      }),
    ).toBe(true);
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

  it("strictly keeps only dated content inside an explicit inclusive date range", () => {
    const normalized = normalizeEngineResult(
      {
        records: 5,
        result: [
          { video_id: "before", description: "before", create_time_iso: "2026-06-30T16:59:59Z" },
          { video_id: "start", description: "start", create_time_iso: "2026-06-30T17:00:00Z" },
          { video_id: "end", description: "end", create_time_iso: "2026-07-15T16:59:59Z" },
          { video_id: "after", description: "after", create_time_iso: "2026-07-15T17:00:00Z" },
          { video_id: "undated", description: "undated" },
        ],
      },
      {
        params: {
          max_posts: 20,
          date_from: "2026-07-01",
          date_to: "2026-07-15",
        },
      },
    ) as {
      records: number;
      result: Array<{ video_id: string }>;
      dateWindow: { from: string; to: string; strict: boolean };
    };

    expect(normalized.records).toBe(2);
    expect(normalized.result.map((item) => item.video_id)).toEqual(["start", "end"]);
    expect(normalized.dateWindow).toEqual({
      from: "2026-07-01",
      to: "2026-07-15",
      strict: true,
    });
  });

  it("reads Instagram and TikTok dates nested inside raw records", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          posts: [
            { raw: { post_id: "inside", taken_at: 1_783_465_200 } },
            { raw: { post_id: "outside", createTime: 1_780_873_200 } },
            { raw: { post_id: "undated" } },
          ],
        },
      },
      {
        params: {
          date_from: "2026-07-01",
          date_to: "2026-07-15",
        },
      },
    ) as {
      records: number;
      result: { posts: Array<{ raw: { post_id: string } }> };
    };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((item) => item.raw.post_id)).toEqual(["inside"]);
  });

  it("requires one matching synonym from every relevance group", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          posts: [
            {
              video_id: "exact",
              caption:
                "Mentan Andi Amran Sulaiman menegaskan setiap pabrik gula wajib memiliki kebun tebu.",
            },
            {
              video_id: "wrong-topic",
              caption: "Mentan Amran membahas koperasi petani dan distribusi pupuk.",
            },
            {
              video_id: "wrong-actor",
              caption: "Pabrik gula baru akan membangun kebun tebu terintegrasi.",
            },
          ],
        },
      },
      {
        params: {
          required_term_groups: [
            ["mentan amran", "andi amran sulaiman"],
            ["pabrik tebu", "pabrik gula", "kebun tebu"],
          ],
        },
      },
    ) as {
      records: number;
      result: { posts: Array<{ video_id: string }> };
      relevanceFilter: { strict: boolean };
    };
    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.video_id)).toEqual(["exact"]);
    expect(normalized.relevanceFilter.strict).toBe(true);
  });

  it("rejects lexical noise even when required terms are present", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          posts: [
            {
              video_id: "policy",
              caption: "Mentan Amran mewajibkan pabrik gula memiliki kebun tebu sendiri.",
            },
            {
              video_id: "culinary-noise",
              caption:
                "Resep gula aren dari Mentan Amran, terinspirasi pabrik gula dan kebun tebu.",
            },
          ],
        },
      },
      {
        params: {
          required_term_groups: [["mentan amran"], ["pabrik gula"], ["kebun tebu"]],
          excluded_terms: ["gula aren", "resep"],
        },
      },
    ) as {
      records: number;
      result: { posts: Array<{ video_id: string }> };
    };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.video_id)).toEqual(["policy"]);
  });

  it("keeps an anchor plus contextual companion from comma-separated manual queries", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          posts: [
            {
              post_id: "policy",
              caption: "Presiden Prabowo meminta produksi gula digenjot melalui kebun tebu.",
            },
            {
              post_id: "wrong-topic",
              caption: "Peringatan keras Eks Menkopolhukam Mahfud MD soal isu lain.",
            },
            {
              post_id: "missing-context",
              caption: "Prabowo menghadiri acara nasional.",
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "prabowo, produksi gula, kebun tebu",
          max_posts: 10,
        },
      },
    ) as {
      records: number;
      result: { posts: Array<{ post_id: string }> };
      relevanceFilter: {
        source: string;
        strict: boolean;
        anchorRequired: boolean;
        minimumGroupMatches: number;
      };
    };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.post_id)).toEqual(["policy"]);
    expect(normalized.relevanceFilter).toMatchObject({
      source: "automatic",
      strict: false,
      anchorRequired: true,
      minimumGroupMatches: 2,
    });
  });

  it("slightly relaxes three-group precision while preserving actor and object context", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          posts: [
            {
              post_id: "actor-object",
              caption: "Mentan Amran memperketat tata kelola industri gula nasional.",
            },
            {
              post_id: "actor-action",
              caption: "Mentan Amran menegaskan pabrik wajib memiliki kebun sendiri.",
            },
            {
              post_id: "object-action-without-actor",
              caption: "Industri gula wajib memiliki kebun tebu sendiri.",
            },
            {
              post_id: "actor-only",
              caption: "Mentan Amran menghadiri agenda olahraga.",
            },
          ],
        },
      },
      {
        params: {
          required_term_groups: [
            ["mentan amran", "andi amran"],
            ["industri gula", "pabrik gula"],
            ["wajib memiliki", "memperketat"],
          ],
        },
      },
    ) as {
      records: number;
      result: { posts: Array<{ post_id: string }> };
      relevanceFilter: { strict: boolean; minimumGroupMatches: number };
    };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.post_id)).toEqual(["actor-object"]);
    expect(normalized.relevanceFilter).toMatchObject({
      strict: false,
      minimumGroupMatches: 2,
    });
  });

  it("uses nested Twitter card context and does not auto-exclude relevant public figures", () => {
    const normalized = normalizeEngineResult(
      {
        result: [
          {
            tweet_id: "relevant",
            content:
              "Mentan Amran memperketat tata kelola industri gula sesuai arahan Presiden Prabowo.",
            raw: {
              card: {
                title: "Presiden Minta Pabrik Gula Wajib Punya Kebun Tebu",
                description:
                  "Mentan Amran mewajibkan pabrik gula rafinasi punya kebun sendiri.",
              },
            },
          },
        ],
      },
      {
        actor: "twitter_search_tweets",
        params: {
          keyword: "Menteri Pertanian Amran industri gula wajib punya kebun tebu",
        },
      },
    ) as { records: number; result: Array<{ tweet_id: string }> };

    expect(normalized.records).toBe(1);
    expect(normalized.result.map((tweet) => tweet.tweet_id)).toEqual(["relevant"]);
  });

  it("derives sugar-policy context from compact hashtag-style queries", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          posts: [
            {
              post_id: "relevant",
              caption: "Mentan Amran meninjau pabrik gula dan kebun tebu terintegrasi.",
            },
            {
              post_id: "mahfud-noise",
              caption: "Mahfud MD memberi peringatan keras dalam video viral.",
            },
            {
              post_id: "health-noise",
              caption: "Tips kesehatan menjaga gula darah setelah makan.",
            },
          ],
        },
      },
      {
        actor: "hashtag_search",
        params: {
          hashtag: "mentanamranpabriktebu",
          max_posts: 10,
        },
      },
    ) as {
      records: number;
      result: { posts: Array<{ post_id: string }> };
      relevanceFilter: { source: string };
    };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.post_id)).toEqual(["relevant"]);
    expect(normalized.relevanceFilter.source).toBe("automatic");
  });

  it("removes Twitter retweets and duplicates then ranks originals by engagement", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          tweets: [
            {
              tweet_id: "retweet",
              content: "RT @akun Mentan Amran pabrik gula wajib memiliki kebun tebu",
              stats: { like_count: 50_000 },
            },
            {
              tweet_id: "original-low",
              content: "Mentan Amran: pabrik gula wajib memiliki kebun tebu",
              raw: { retweetedTweet: null, retweeted_status: null },
              stats: { like_count: 10, reply_count: 2 },
            },
            {
              tweet_id: "original-high",
              content: "Mentan Amran menegaskan pabrik gula wajib memiliki kebun tebu",
              stats: { like_count: 500, reply_count: 80, quote_count: 30 },
            },
            {
              tweet_id: "original-high",
              content: "duplikat",
              stats: { like_count: 1 },
            },
          ],
        },
      },
      {
        actor: "twitter_search_tweets",
        params: {
          required_term_groups: [["mentan amran"], ["pabrik gula"], ["wajib memiliki kebun tebu"]],
        },
      },
    ) as {
      records: number;
      result: { tweets: Array<{ tweet_id: string }> };
    };

    expect(normalized.records).toBe(2);
    expect(normalized.result.tweets.map((tweet) => tweet.tweet_id)).toEqual([
      "original-high",
      "original-low",
    ]);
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
