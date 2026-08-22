import {
  engineResultError,
  engineResultMatchStatus,
  engineResultRecords,
  hasExplicitLookbackWindow,
  normalizeEngineResult,
  rankGeneralSearchCandidates,
} from "./engine-result-normalizer";

describe("engine result normalizer", () => {
  it("distinguishes a successful empty search from a source failure", () => {
    expect(engineResultMatchStatus({ result: { item: { match_status: "NO_MATCH" } } })).toBe(
      "NO_MATCH",
    );
  });

  it("surfaces a technical source failure from a completed Instagram payload", () => {
    expect(
      engineResultError({
        status: "completed",
        result: [
          {
            item: {
              error: "Feed profil tidak tersedia (HTTP 404)",
              searched_sources: [
                { username: "detikcom", error: "Feed profil tidak tersedia (HTTP 404)" },
              ],
            },
          },
        ],
      }),
    ).toBe("Feed profil tidak tersedia (HTTP 404)");
  });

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

  it("synchronizes an Instagram empty state after strict date filtering", () => {
    const normalized = normalizeEngineResult(
      {
        result: [
          {
            item: {
              actor: "keyword_search",
              success: true,
              error: null,
              posts: [{ post_id: "undated", caption: "Teddy Indra Wijaya" }],
              summary: { returned_posts: 1, sources_successful: 1 },
            },
          },
        ],
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Teddy Indra Wijaya",
          date_from: "2026-07-28",
          date_to: "2026-08-03",
        },
      },
    ) as {
      records: number;
      result: Array<{
        item: {
          success: boolean;
          match_status: string;
          error: null;
          posts: unknown[];
          summary: { returned_posts: number; sources_successful: number };
        };
      }>;
    };

    expect(normalized.records).toBe(0);
    expect(normalized.result[0]?.item).toMatchObject({
      success: true,
      match_status: "NO_MATCH",
      error: null,
      posts: [],
      summary: { returned_posts: 0, sources_successful: 1 },
    });
    expect(engineResultError(normalized)).toBeNull();
  });

  it("keeps every post matching the primary actor without a strict context gate", () => {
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
    expect(normalized.records).toBe(2);
    expect(normalized.result.posts.map((post) => post.video_id)).toEqual(["exact", "wrong-topic"]);
    expect(normalized.relevanceFilter.strict).toBe(false);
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

  it("treats the first manual query as the anchor and context as ranking signals", () => {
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

    expect(normalized.records).toBe(2);
    expect(normalized.result.posts.map((post) => post.post_id)).toEqual([
      "policy",
      "missing-context",
    ]);
    expect(normalized.relevanceFilter).toMatchObject({
      source: "automatic",
      strict: false,
      anchorRequired: true,
      minimumGroupMatches: 1,
    });
  });

  it("keeps official and public accounts in general retrieval", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          posts: [
            {
              post_id: "small-viral",
              caption: "Prabowo menyampaikan kebijakan terbaru.",
              owner: { username: "akun_kecil" },
              like_count: 900_000,
            },
            {
              post_id: "tempo",
              caption: "Prabowo menyampaikan kebijakan terbaru.",
              owner: { username: "tempodotco" },
              like_count: 100,
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: { keyword: "prabowo", max_posts: 10 },
      },
    ) as {
      records: number;
      result: { posts: Array<{ post_id: string }> };
    };

    expect(normalized.records).toBe(2);
    expect(normalized.result.posts.map((post) => post.post_id)).toEqual(["small-viral", "tempo"]);
  });

  it("enforces the configured Indonesian media allowlist when media_only is enabled", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          posts: [
            {
              post_id: "random",
              caption: "Tukin TNI kembali dibahas.",
              owner: { username: "akun_random" },
              like_count: 900_000,
            },
            {
              post_id: "idx",
              caption: "Tukin TNI kembali dibahas.",
              owner: { username: "idx_channel" },
              like_count: 10,
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "tukin tni",
          search_scope: "broad",
          media_only: true,
          max_posts: 10,
        },
      },
    ) as {
      records: number;
      result: { posts: Array<{ post_id: string }> };
    };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.post_id)).toEqual(["idx"]);
  });

  it("enforces the media sources selected by the scheduler", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          posts: [
            {
              post_id: "tempo",
              caption: "Mahfud MD berbicara.",
              owner: { username: "tempodotco" },
            },
            {
              post_id: "kompas",
              caption: "Mahfud MD berbicara.",
              owner: { username: "kompascom" },
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Mahfud MD",
          media_only: true,
          official_media_accounts: ["kompascom"],
          max_posts: 10,
        },
      },
    ) as { records: number; result: { posts: Array<{ post_id: string }> } };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.post_id)).toEqual(["kompas"]);
  });

  it("recognizes official news publisher names while filtering corpus results", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          articles: [
            { article_id: "official", title: "Berita nasional", source: "CNN Indonesia" },
            { article_id: "random", title: "Berita lain", source: "Portal Tidak Dikenal" },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "site:cnnindonesia.com",
          preserve_unfiltered: true,
          media_only: true,
          max_articles: 20,
        },
      },
    ) as {
      records: number;
      result: { articles: Array<{ article_id: string }> };
    };

    expect(normalized.records).toBe(1);
    expect(normalized.result.articles.map((article) => article.article_id)).toEqual(["official"]);
  });

  it("preserves relevant official News for a quoted OR corpus query", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "news",
        result: {
          articles: [
            {
              article_id: "mbg-detik",
              title: "Evaluasi program MBG dilanjutkan pemerintah",
              source: "detikHealth",
              publish_date: "2026-08-12T05:00:02",
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: '"MBG" OR "Makanan Bergizi Gratis"',
          schedule_query: "MBG",
          preserve_unfiltered: true,
          media_only: true,
          official_media_domains: ["detik.com"],
          max_articles: 20,
        },
      },
    ) as { records: number; result: { articles: Array<{ article_id: string }> } };

    expect(normalized.records).toBe(1);
    expect(normalized.result.articles[0]?.article_id).toBe("mbg-detik");
  });

  it("matches news publisher aliases against configured official domains", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "news",
        result: {
          articles: [
            {
              article_id: "kompas",
              title: "Demo mahasiswa berlangsung tertib",
              source: "Kompas.com",
            },
            {
              article_id: "unknown",
              title: "Demo mahasiswa berlangsung tertib",
              source: "Portal Tidak Dikenal",
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "demo mahasiswa",
          relevance_mode: "broad",
          preserve_unfiltered: true,
          media_only: true,
          official_media_domains: ["kompas.com"],
          max_articles: 20,
        },
      },
    ) as {
      records: number;
      result: { articles: Array<{ article_id: string }> };
    };

    expect(normalized.records).toBe(1);
    expect(normalized.result.articles.map((article) => article.article_id)).toEqual(["kompas"]);
  });

  it("keeps official BEMUI News when Google RSS exposes only the publisher label", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "news",
        result: {
          articles: [
            {
              article_id: "kontan-bemui",
              title:
                "BEM UI Demo di Bundaran HI, Bawa 8 Tuntutan dan Pertanyakan Makna Kemerdekaan",
              source: "Kontan TV",
              publish_date: "2026-08-18T12:15:02",
              url: "https://news.google.com/rss/articles/kontan-bemui?oc=5",
            },
            {
              article_id: "unofficial-bemui",
              title: "BEM UI Gelar Demo di Bundaran HI",
              source: "Portal Tidak Dikenal",
              publish_date: "2026-08-18T11:00:00",
              url: "https://news.google.com/rss/articles/unknown?oc=5",
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "BEMUI",
          date_from: "2026-08-14",
          date_to: "2026-08-20",
          relevance_mode: "broad",
          media_only: true,
          official_media_domains: ["kontan.co.id"],
          max_articles: 10,
        },
      },
    ) as { records: number; result: { articles: Array<{ article_id: string }> } };

    expect(normalized.records).toBe(1);
    expect(normalized.result.articles.map((article) => article.article_id)).toEqual([
      "kontan-bemui",
    ]);
  });

  it("maps official Google News publisher-family labels to configured media domains", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "news",
        result: {
          articles: [
            { article_id: "detik", title: "Prabowo di 20detik", source: "20detik" },
            { article_id: "kompas", title: "Prabowo di Kompas TV", source: "Kompas.tv" },
            { article_id: "cnn", title: "Prabowo di CNN", source: "CNN Indonesia" },
            {
              article_id: "sindo",
              title: "Prabowo di SINDOnews",
              source: "SINDOnews Nasional",
            },
            { article_id: "unknown", title: "Prabowo di portal lain", source: "Portal Lain" },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Prabowo",
          relevance_mode: "broad",
          media_only: true,
          official_media_domains: ["detik.com", "kompas.com", "cnnindonesia.com", "sindonews.com"],
          max_articles: 8,
        },
      },
    ) as { records: number; result: { articles: Array<{ article_id: string }> } };

    expect(normalized.records).toBe(4);
    expect(normalized.result.articles.map((article) => article.article_id).sort()).toEqual([
      "cnn",
      "detik",
      "kompas",
      "sindo",
    ]);
  });

  it("keeps dated official News that repeatedly uses an issue acronym", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "news",
        result: {
          articles: [
            {
              article_id: "detik",
              title: "Kepala BGN menjelaskan evaluasi program MBG",
              source: "detikHealth",
              publish_date: "2026-08-12T05:00:02",
              url: "https://news.google.com/articles/detik",
            },
            {
              article_id: "tempo",
              title: "Pengawasan keamanan pangan MBG diperketat",
              source: "Tempo.co",
              publish_date: "2026-08-12T04:00:02",
              url: "https://news.google.com/articles/tempo",
            },
            {
              article_id: "antara",
              title: "BGN memperbarui tata kelola MBG",
              source: "ANTARA News",
              publish_date: "2026-08-12T03:00:02",
              url: "https://news.google.com/articles/antara",
            },
            {
              article_id: "noise",
              title: "Agenda olahraga nasional hari ini",
              source: "Kompas.com",
              publish_date: "2026-08-12T02:00:02",
              url: "https://news.google.com/articles/noise",
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Makanan Bergizi Gratis",
          date_from: "2026-08-06",
          date_to: "2026-08-12",
          relevance_mode: "broad",
          media_only: true,
          official_media_domains: ["detik.com", "tempo.co", "antaranews.com", "kompas.com"],
          max_articles: 20,
        },
      },
    ) as {
      records: number;
      result: { articles: Array<{ article_id: string }> };
    };

    expect(normalized.records).toBe(3);
    expect(normalized.result.articles.map((article) => article.article_id)).toEqual([
      "detik",
      "tempo",
      "antara",
    ]);
  });

  it("keeps actor mentions and uses context as an additional relevance score", () => {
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

    expect(normalized.records).toBe(3);
    expect(normalized.result.posts.map((post) => post.post_id)).toEqual([
      "actor-object",
      "actor-action",
      "actor-only",
    ]);
    expect(normalized.relevanceFilter).toMatchObject({
      strict: false,
      minimumGroupMatches: 1,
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
                description: "Mentan Amran mewajibkan pabrik gula rafinasi punya kebun sendiri.",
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

  it("ranks broad TikTok results by the full entity and limits each creator to three posts", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "tiktok",
        result: {
          posts: [
            {
              video_id: "partial-viral",
              caption: "Prabowo menyampaikan agenda terbaru",
              username: "viral",
              play_count: 9_000_000,
              like_count: 800_000,
            },
            {
              video_id: "exact-1",
              caption: "Prabowo Subianto menyampaikan agenda terbaru",
              username: "creator-a",
              play_count: 1_000,
              comment_count: 120,
            },
            {
              video_id: "exact-2",
              caption: "Pidato Prabowo Subianto hari ini",
              username: "creator-a",
              play_count: 900,
              share_count: 80,
            },
            {
              video_id: "exact-3",
              caption: "Kegiatan Prabowo Subianto terbaru",
              username: "creator-a",
              play_count: 800,
              like_count: 300,
            },
            {
              video_id: "ordered",
              caption: "Prabowo hadir bersama para menteri; Subianto lalu memberi arahan",
              username: "creator-b",
              play_count: 700,
              comment_count: 70,
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Prabowo Subianto",
          relevance_mode: "broad",
          media_only: false,
          max_posts: 10,
        },
      },
    ) as {
      result: { posts: Array<{ video_id: string; username: string; ranking_strategy: string }> };
    };

    expect(normalized.result.posts.map((post) => post.video_id)).not.toContain("partial-viral");
    expect(normalized.result.posts.filter((post) => post.username === "creator-a")).toHaveLength(3);
    expect(normalized.result.posts[0]?.ranking_strategy).toBe("tiktok_general_search_v3");
  });

  it("keeps only original Indonesian tweets and prioritizes active discussion in broad mode", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "twitter",
        result: {
          tweets: [
            {
              tweet_id: "quote",
              content: "Gibran Rakabuming dibahas",
              lang: "id",
              raw: { quotedTweet: { id: "source" } },
              stats: { like_count: 50_000 },
            },
            {
              tweet_id: "reply",
              content: "Gibran Rakabuming dibahas",
              lang: "id",
              raw: { inReplyToTweetId: "source" },
              stats: { like_count: 40_000 },
            },
            {
              tweet_id: "foreign",
              content: "Gibran Rakabuming public discussion",
              lang: "en",
              stats: { reply_count: 5_000 },
            },
            {
              tweet_id: "likes",
              content: "Gibran Rakabuming dibahas publik",
              lang: "id",
              author: { username: "akun-a" },
              stats: { like_count: 2_000, reply_count: 2 },
            },
            {
              tweet_id: "discussion",
              content: "Gibran Rakabuming dibahas publik",
              lang: "id",
              author: { username: "akun-b" },
              stats: { like_count: 20, reply_count: 900, quote_count: 150 },
            },
          ],
        },
      },
      {
        actor: "twitter_search_tweets",
        params: {
          keyword: "Gibran Rakabuming -filter:retweets",
          lang: "id",
          relevance_mode: "broad",
          media_only: false,
          limit: 10,
        },
      },
    ) as { result: { tweets: Array<{ tweet_id: string; ranking_strategy: string }> } };

    expect(normalized.result.tweets.map((tweet) => tweet.tweet_id)).toEqual([
      "discussion",
      "likes",
    ]);
    expect(normalized.result.tweets[0]?.ranking_strategy).toBe("twitter_general_search_v4");
  });

  it("keeps relevant zero-engagement posts as discovery evidence and ranks freshness first", () => {
    const normalized = normalizeEngineResult(
      {
        result: {
          posts: [
            {
              video_id: "old-zero",
              caption: "Mahfud MD membahas penegakan hukum",
              create_time: Math.trunc((Date.now() - 3 * 60 * 60 * 1_000) / 1_000),
              play_count: 0,
              like_count: 0,
              comment_count: 0,
              share_count: 0,
            },
            {
              video_id: "new-zero",
              caption: "Mahfud MD membahas penegakan hukum terbaru",
              create_time: Math.trunc((Date.now() - 30 * 60 * 1_000) / 1_000),
              play_count: 0,
              like_count: 0,
              comment_count: 0,
              share_count: 0,
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Mahfud MD",
          relevance_mode: "broad",
          media_only: false,
          max_posts: 10,
        },
      },
    ) as {
      records: number;
      result: {
        posts: Array<{ video_id: string; sample_quality: string; sample_confidence: string }>;
      };
    };

    expect(normalized.records).toBe(2);
    expect(normalized.result.posts.map((post) => post.video_id)).toEqual(["new-zero", "old-zero"]);
    expect(normalized.result.posts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sample_quality: "DISCOVERY", sample_confidence: "LOW" }),
      ]),
    );
  });

  it("validates a general Instagram multi-word query as one dynamic entity", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "instagram",
        result: {
          posts: [
            {
              post_id: "single-noise",
              caption: "Panjaitan Wedding berlangsung meriah",
              like_count: 50_000,
            },
            {
              post_id: "exact",
              caption: "Luhut Binsar Panjaitan menghadiri rapat kabinet",
              like_count: 20,
            },
            {
              post_id: "alias",
              caption: "Pak Luhut membuka rapat koordinasi",
              like_count: 10,
            },
            {
              post_id: "near",
              caption: "Luhut hari ini bertemu Binsar dalam rapat",
              like_count: 5,
            },
            { post_id: "weak-single", caption: "Luhut", like_count: 80_000 },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Luhut Binsar Panjaitan",
          media_only: false,
          max_posts: 10,
        },
      },
    ) as {
      records: number;
      result: {
        posts: Array<{
          post_id: string;
          entity_match_type: string;
          final_score: number;
        }>;
      };
      entityMatching: { primaryPhrase: string; strategy: string };
    };

    expect(normalized.records).toBe(3);
    expect(normalized.result.posts.map((post) => post.post_id)).toEqual(["exact", "near", "alias"]);
    expect(normalized.result.posts[0]).toMatchObject({
      entity_match_type: "exact_phrase",
    });
    expect(normalized.entityMatching).toMatchObject({
      strategy: "dynamic_entity_matching",
      primaryPhrase: "luhut binsar panjaitan",
    });
  });

  it("keeps Instagram v4 relevance when a CamelCase hashtag passes the engine pipeline", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "instagram",
        result: {
          posts: [
            {
              post_id: "healthy-ordered",
              caption: "Seskab Teddy menyampaikan agenda kabinet #MayorTeddy",
              like_count: 18,
              comment_count: 2,
              view_count: 900,
              relevance_score: 92,
              ranking_strategy: "instagram_general_search_v4",
            },
            {
              post_id: "exact-zero",
              caption: "Mayor Teddy menghadiri rapat kabinet",
              like_count: 0,
              comment_count: 0,
              view_count: 0,
              relevance_score: 100,
              ranking_strategy: "instagram_general_search_v4",
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Mayor Teddy",
          relevance_mode: "broad",
          media_only: false,
          max_posts: 10,
        },
      },
    ) as {
      records: number;
      result: {
        posts: Array<{
          post_id: string;
          relevance_score: number;
          ranking_strategy: string;
        }>;
      };
    };

    expect(normalized.records).toBe(2);
    expect(normalized.result.posts.map((post) => post.post_id)).toEqual([
      "healthy-ordered",
      "exact-zero",
    ]);
    expect(normalized.result.posts[0]).toMatchObject({
      ranking_strategy: "instagram_general_search_v4",
    });
    expect(normalized.result.posts[0]!.relevance_score).toBeGreaterThanOrEqual(92);
  });

  it("ranks Instagram known engagement above known zero and missing metrics", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        {
          id: "missing",
          platform: "instagram",
          text: "Mayor Teddy menghadiri rapat kabinet",
          authorUsername: "creator-missing",
          postedAt: new Date(),
          likeCount: 0n,
          commentCount: 0n,
          viewCount: 0n,
          shareCount: 0n,
          metadata: { caption: "Mayor Teddy menghadiri rapat kabinet" },
        },
        {
          id: "zero",
          platform: "instagram",
          text: "Mayor Teddy memberikan keterangan rapat",
          authorUsername: "creator-zero",
          postedAt: new Date(),
          likeCount: 0n,
          commentCount: 0n,
          viewCount: 0n,
          shareCount: 0n,
          metadata: {
            caption: "Mayor Teddy memberikan keterangan rapat",
            like_count: 0,
            comment_count: 0,
            view_count: 0,
            share_count: 0,
          },
        },
        {
          id: "healthy",
          platform: "instagram",
          text: "Mayor Teddy membahas agenda kabinet terbaru",
          authorUsername: "creator-healthy",
          postedAt: new Date(),
          likeCount: 12_000n,
          commentCount: 500n,
          viewCount: 250_000n,
          shareCount: 300n,
          metadata: {
            caption: "Mayor Teddy membahas agenda kabinet terbaru",
            like_count: 12_000,
            comment_count: 500,
            view_count: 250_000,
            share_count: 300,
          },
        },
      ],
      "Mayor Teddy",
      20,
    );

    expect(ranked.map((post) => post.id)).toEqual(["healthy", "zero", "missing"]);
    expect(ranked[0]).toMatchObject({
      quality_tier: "HIGH",
      engagement_unknown: false,
      ranking_strategy: "instagram_general_search_v4",
    });
    expect(ranked[1]).toMatchObject({ quality_tier: "LOW", engagement_unknown: false });
    expect(ranked[2]).toMatchObject({ quality_tier: "UNKNOWN", engagement_unknown: true });
  });

  it("downgrades high-engagement Instagram captions that only append the target hashtag", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        {
          id: "contextual",
          platform: "instagram",
          text: "Mayor Teddy menghadiri rapat kabinet dan memberi keterangan",
          authorUsername: "reporter",
          like_count: 120,
          comment_count: 14,
          view_count: 4_000,
        },
        {
          id: "hashtag-only",
          platform: "instagram",
          text: "Gokil wasit Oman #MayorTeddy #viral",
          authorUsername: "viral",
          like_count: 90_000,
          comment_count: 8_000,
          view_count: 3_000_000,
        },
      ],
      "Mayor Teddy",
      20,
    );

    expect(ranked.map((item) => item.id)).toEqual(["contextual", "hashtag-only"]);
    expect(ranked[1]).toMatchObject({
      entity_match_type: "raw_identity_exact",
      quality_tier: "MEDIUM",
    });
    expect(Number(ranked[1]?.quality_score)).toBeLessThan(Number(ranked[0]?.quality_score));
  });

  it("keeps validated Twitter aliases and rejects a viral bare-name match", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        {
          tweet_id: "exact",
          platform: "twitter",
          text: "Mayor Teddy menghadiri rapat kabinet",
          authorUsername: "setkab",
          like_count: 20,
        },
        ...["a", "b", "c"].map((suffix, index) => ({
          tweet_id: `alias-${suffix}`,
          platform: "twitter",
          text: `Seskab Teddy menyampaikan agenda kabinet ${index}`,
          authorUsername: `media-${suffix}`,
          like_count: 10 - index,
        })),
        {
          tweet_id: "viral-noise",
          platform: "twitter",
          text: "Teddy tampil dalam konser malam ini",
          authorUsername: "viral",
          like_count: 500_000,
        },
      ],
      "Mayor Teddy",
      20,
    );

    expect(ranked.map((item) => item.tweet_id)).toEqual(["exact", "alias-a", "alias-b", "alias-c"]);
    expect(ranked.find((item) => item.tweet_id === "alias-a")).toMatchObject({
      entity_match_accepted: true,
      ranking_strategy: "twitter_general_search_v4",
    });
  });

  it("rejects fresh zero-interaction Twitter noise that matches only an actor mention", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        {
          tweet_id: "mention-only-noise",
          platform: "twitter",
          text: "Tolong tindak akun ini sekarang @prabowo",
          authorUsername: "noise",
          view_count: 1,
          like_count: 0,
          reply_count: 0,
          created_at: new Date().toISOString(),
        },
        {
          tweet_id: "representative",
          platform: "twitter",
          text: "Prabowo memimpin rapat kabinet membahas program pemerintah",
          authorUsername: "reporter",
          view_count: 20,
          like_count: 0,
          reply_count: 0,
          created_at: new Date().toISOString(),
        },
      ],
      "Prabowo",
      10,
    );

    expect(ranked.map((item) => item.tweet_id)).toEqual(["representative"]);
  });

  it("filters and ranks broad News by validated entity, official source, quality, and canonical URL", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "news",
        result: {
          articles: [
            {
              article_id: "exact",
              title: "Mayor Teddy menghadiri rapat kabinet di Jakarta",
              summary: "Sekretaris Kabinet menghadiri rapat dan menyampaikan agenda pemerintah.",
              source: "Kompas",
              url: "https://kompas.com/nasional/exact?utm_source=rss",
              published_at: new Date().toISOString(),
            },
            ...["a", "b", "c"].map((suffix) => ({
              title: `Seskab Teddy menjelaskan agenda pemerintah ${suffix}`,
              summary: "Penjelasan resmi mengenai agenda kabinet dan kebijakan pemerintah.",
              source: suffix === "a" ? "Detik" : suffix === "b" ? "Tempo" : "CNN Indonesia",
              url: `https://example.com/alias-${suffix}`,
              published_at: new Date(Date.now() - 3_600_000).toISOString(),
            })),
            {
              title: "Seskab Teddy menjelaskan agenda pemerintah a",
              summary: "Salinan artikel yang sama.",
              source: "Detik",
              url: "https://example.com/alias-a?utm_medium=duplicate",
              published_at: new Date().toISOString(),
            },
            {
              article_id: "noise",
              title: "Teddy bear menjadi tren hadiah",
              source: "Kompas",
              url: "https://kompas.com/lifestyle/teddy-bear",
            },
            {
              article_id: "unofficial",
              title: "Mayor Teddy menghadiri rapat kabinet",
              source: "Portal Tidak Dikenal",
              url: "https://unknown.example/mayor-teddy",
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: '"mayor teddy" OR "seskab teddy"',
          schedule_query: "Mayor Teddy",
          relevance_mode: "broad",
          media_only: true,
          max_articles: 20,
        },
      },
    ) as {
      records: number;
      result: { articles: Array<{ article_id?: string; title: string; ranking_strategy: string }> };
    };

    expect(normalized.records).toBe(4);
    expect(normalized.result.articles.map((article) => article.article_id)).not.toContain("noise");
    expect(normalized.result.articles.map((article) => article.article_id)).not.toContain(
      "unofficial",
    );
    expect(
      normalized.result.articles.filter((article) => article.title.includes("agenda pemerintah a")),
    ).toHaveLength(1);
    expect(normalized.result.articles[0]?.ranking_strategy).toBe("news_general_search_v1");
  });

  it("marks an empty successful News collection as NO_MATCH instead of retryable failure", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "news",
        result: {
          query: "Luhut Binsar Panjaitan",
          sources: ["google_rss"],
          items: [],
          articles: [],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Luhut Binsar Panjaitan",
          max_articles: 9,
        },
      },
    );

    expect(engineResultRecords(normalized)).toBe(0);
    expect(engineResultMatchStatus(normalized)).toBe("NO_MATCH");
    expect(engineResultError(normalized)).toBeNull();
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
            { id: "comment-3", text: "third", like_count: 3 },
            { id: "comment-1", text: "first", like_count: 12 },
            { id: "comment-2", text: "second", like_count: 8 },
          ],
        },
      },
      { actor: "video_comments", params: { max_comments: 2 } },
    ) as { records: number; result: { comments: unknown[] } };

    expect(normalized.records).toBe(2);
    expect(normalized.result.comments).toHaveLength(2);
    expect(normalized.result.comments).toEqual([
      expect.objectContaining({ id: "comment-1", like_count: 12 }),
      expect.objectContaining({ id: "comment-2", like_count: 8 }),
    ]);
  });
});
