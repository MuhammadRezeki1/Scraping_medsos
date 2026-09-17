import {
  engineResultError,
  engineResultMatchStatus,
  engineResultRecords,
  hasExplicitLookbackWindow,
  normalizeEngineResult,
  rankGeneralSearchCandidates,
  rankGeneralSearchCandidatesWithDiagnostics,
} from "./engine-result-normalizer";

describe("engine result normalizer", () => {
  const twitterCandidate = (
    id: string,
    likes: number | null,
    overrides: Record<string, unknown> = {},
  ) => ({
    tweet_id: id,
    platform: "twitter",
    text: `Prabowo membahas kebijakan publik dan agenda pemerintahan nasional ${id}`,
    authorUsername: `author-${id}`,
    verified: true,
    ...(likes === null ? {} : { like_count: likes }),
    ...(likes === null
      ? {}
      : {
          reply_count: Math.max(0, Math.floor(likes / 10)),
          retweet_count: Math.max(0, Math.floor(likes / 8)),
          quote_count: Math.max(0, Math.floor(likes / 20)),
        }),
    view_count: likes === null ? 1_000 : likes * 100,
    created_at: "2026-08-22T10:00:00.000Z",
    ...overrides,
  });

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

  it("keeps zero-engagement corpus posts only when every dataset keyword term matches", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "instagram",
        result: {
          posts: [
            {
              media_id: "both-zero",
              caption: "Prabowo membahas evaluasi program MBG hari ini",
              taken_at: "2026-08-24T03:00:00.000Z",
              like_count: 0,
              comment_count: 0,
              view_count: 0,
            },
            {
              media_id: "only-prabowo",
              caption: "Prabowo menghadiri agenda kenegaraan",
              taken_at: "2026-08-24T03:15:00.000Z",
              like_count: 99_000,
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "prabowo mbg",
          preserve_unfiltered: true,
          dataset_require_all_terms: true,
          required_term_groups: [["prabowo"], ["mbg"]],
          date_from: "2026-08-24",
          date_to: "2026-08-24",
          max_posts: 50,
        },
      },
    ) as {
      records: number;
      result: { posts: Array<{ media_id: string; like_count: number }> };
      relevanceFilter: { corpusRankingBypassed: boolean; strict: boolean };
    };

    expect(normalized.relevanceFilter).toEqual({
      requiredTermGroups: [["prabowo"], ["mbg"]],
      strict: true,
      minimumGroupMatches: 2,
      source: "dataset-required-terms",
      corpusRankingBypassed: true,
    });
    expect(normalized.result.posts).toEqual([
      expect.objectContaining({ media_id: "both-zero", like_count: 0 }),
    ]);
    expect(normalized.records).toBe(1);
  });

  it("does not discard an explicit Twitter issue query in the generic entity resolver", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "twitter",
        result: [
          {
            tweet_id: "ruu-perampas",
            content: "Draf RUU Perampas harus diawasi publik dan DPR.",
            created_at: "2026-09-02T03:00:00.000Z",
          },
          {
            tweet_id: "ruu-perampasan-aset",
            content: "Pembahasan RUU Perampasan Aset kembali menjadi sorotan.",
            created_at: "2026-09-02T04:00:00.000Z",
          },
          {
            tweet_id: "unrelated-ruu",
            content: "RUU lain dibahas dalam rapat hari ini.",
            created_at: "2026-09-02T05:00:00.000Z",
          },
          {
            tweet_id: "unrelated-assets",
            content: "Perampasan aset terjadi tanpa membahas rancangan undang-undang.",
            created_at: "2026-09-02T06:00:00.000Z",
          },
        ],
      },
      {
        actor: "twitter_search_tweets",
        params: {
          keyword: "ruu AND perampasan AND aset",
          relevance_mode: "broad",
          schedule_output_limit: 20,
          dataset_require_all_terms: true,
          required_term_groups: [
            ["ruu"],
            ["perampasan aset", "perampasan", "perampas", "merampas", "dirampas", "rampas aset"],
          ],
          limit: 50,
        },
      },
    ) as {
      records: number;
      result: Array<{ tweet_id: string }>;
      entityMatching?: unknown;
    };

    expect(normalized.records).toBe(2);
    expect(normalized.result.map((item) => item.tweet_id)).toEqual([
      "ruu-perampas",
      "ruu-perampasan-aset",
    ]);
    expect(normalized.entityMatching).toBeUndefined();
  });

  it("uses the collection-pool limit before the Schedule display target", () => {
    const result = Array.from({ length: 40 }, (_, index) => ({
      tweet_id: `ruu-${index}`,
      content: `RUU Perampasan Aset dibahas publik nomor ${index}`,
    }));
    const normalized = normalizeEngineResult(
      { platform: "twitter", result },
      {
        actor: "twitter_search_tweets",
        params: {
          keyword: "ruu AND perampasan AND aset",
          schedule_output_limit: 20,
          asre_requested_output: 20,
          dataset_collection_limit: 250,
          preserve_unfiltered: true,
          dataset_require_all_terms: true,
          required_term_groups: [["ruu"], ["perampasan", "perampas"]],
        },
      },
    ) as { records: number; result: unknown[] };

    expect(normalized.records).toBe(40);
    expect(normalized.result).toHaveLength(40);
  });

  it("requires the primary keyword concept for a broad dataset corpus", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "instagram",
        result: {
          posts: [
            {
              media_id: "jhonlin",
              caption: "Program sosial Jhonlin Group untuk warga Tanah Bumbu",
              taken_at: "2026-08-27T03:00:00.000Z",
            },
            {
              media_id: "generic-social",
              caption: "Gotong royong memperkuat hubungan sosial warga",
              taken_at: "2026-08-27T04:00:00.000Z",
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "jhonlin",
          relevance_mode: "broad",
          preserve_unfiltered: true,
          dataset_require_all_terms: false,
          required_term_groups: [["jhonlin"]],
          date_from: "2026-08-27",
          date_to: "2026-08-27",
          max_posts: 50,
        },
      },
    ) as {
      records: number;
      result: { posts: Array<{ media_id: string }> };
      relevanceFilter: { corpusRankingBypassed: boolean; strict: boolean };
    };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.media_id)).toEqual(["jhonlin"]);
    expect(normalized.relevanceFilter).toMatchObject({
      strict: false,
      corpusRankingBypassed: true,
      requiredTermGroups: [["jhonlin"]],
    });
  });

  it("does not treat the discovery hashtag as evidence in every dataset post", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "instagram",
        result: {
          posts: [
            {
              media_id: "discovery-only",
              hashtag: "karhutlariau",
              caption: "Titik bakar sampah di lingkungan kampus",
              taken_at: "2026-08-24T03:00:00.000Z",
            },
            {
              media_id: "caption-evidence",
              hashtag: "karhutlariau",
              caption: "Pemadaman kebakaran hutan dan lahan di Riau masih berlangsung",
              taken_at: "2026-08-24T04:00:00.000Z",
            },
          ],
        },
      },
      {
        actor: "hashtag_search",
        params: {
          hashtag: "karhutlariau",
          preserve_unfiltered: true,
          dataset_require_all_terms: true,
          required_term_groups: [["karhutla", "kebakaran hutan dan lahan"], ["riau"]],
          date_from: "2026-08-24",
          date_to: "2026-08-24",
          max_posts: 50,
        },
      },
    ) as { records: number; result: { posts: Array<{ media_id: string }> } };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.media_id)).toEqual(["caption-evidence"]);
  });

  it("keeps a TikTok compact hashtag discovered by keyword search", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "tiktok",
        result: {
          posts: [
            {
              video_id: "karhutla-riau-hashtag",
              url: "https://www.tiktok.com/@warga/video/1",
              caption: "Pemadaman terus dilakukan #karhutlariau",
              hashtags: ["karhutlariau"],
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "karhutla riau",
          preserve_unfiltered: true,
          dataset_require_all_terms: true,
          required_term_groups: [["karhutla"], ["riau"]],
          max_posts: 50,
        },
      },
    ) as { records: number; result: { posts: Array<{ video_id: string }> } };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.video_id)).toEqual(["karhutla-riau-hashtag"]);
  });

  it("applies explicit exclusions when every dataset concept is required", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "instagram",
        result: {
          posts: [
            {
              media_id: "riau-province",
              caption: "Pemadaman karhutla di Kampar masih berlangsung",
              taken_at: "2026-08-24T03:00:00.000Z",
            },
            {
              media_id: "riau-islands",
              caption: "Karhutla terjadi di Batam, Kepulauan Riau",
              taken_at: "2026-08-24T04:00:00.000Z",
            },
          ],
        },
      },
      {
        actor: "hashtag_search",
        params: {
          preserve_unfiltered: true,
          dataset_require_all_terms: true,
          required_term_groups: [
            ["karhutla", "kebakaran hutan dan lahan"],
            ["riau", "kampar"],
          ],
          excluded_terms: ["kepulauan riau", "kepri", "batam"],
          date_from: "2026-08-24",
          date_to: "2026-08-24",
        },
      },
    ) as { records: number; result: { posts: Array<{ media_id: string }> } };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts.map((post) => post.media_id)).toEqual(["riau-province"]);
  });

  it("rejects an out-of-area hashtag when the primary content names another region", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "instagram",
        result: {
          posts: [
            {
              media_id: "other-region-only",
              caption: "Pemadaman karhutla di Sumatera Selatan masih berlangsung",
              hashtags: ["karhutlariau"],
            },
            {
              media_id: "riau-and-other-region",
              caption: "Penanganan karhutla di Riau dilanjutkan setelah kunjungan Kalimantan",
              hashtags: ["karhutlariau"],
            },
            {
              media_id: "hashtag-only-context",
              caption: "Api masih dipadamkan petugas",
              hashtags: ["karhutlariau"],
            },
          ],
        },
      },
      {
        actor: "hashtag_search",
        params: {
          preserve_unfiltered: true,
          dataset_require_all_terms: true,
          required_term_groups: [["karhutla"], ["riau", "pekanbaru", "kampar"]],
          dataset_context_terms: ["riau", "pekanbaru", "kampar"],
          dataset_conflicting_context_terms: ["kalimantan", "sumatera selatan", "jambi"],
        },
      },
    ) as { records: number; result: { posts: Array<{ media_id: string }> } };

    expect(normalized.records).toBe(2);
    expect(normalized.result.posts.map((post) => post.media_id)).toEqual([
      "riau-and-other-region",
      "hashtag-only-context",
    ]);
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

  it("keeps current Habib Bahar coverage from verified national publisher families", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "news",
        result: {
          articles: [
            {
              article_id: "viva",
              title: "Ditantang Habib Bahar, Hercules memilih berdamai",
              source: "VIVA.co.id",
              publish_date: "2026-08-31T07:47:04",
              url: "https://news.google.com/rss/articles/viva?oc=5",
            },
            {
              article_id: "warta-ekonomi",
              title: "Habib Bahar dan Hercules merespons kericuhan",
              source: "Warta Ekonomi",
              publish_date: "2026-08-31T08:53:00",
              url: "https://news.google.com/rss/articles/warta-ekonomi?oc=5",
            },
            {
              article_id: "wartakota",
              title: "Jawab tantangan Habib Bahar, Hercules pilih damai",
              source: "Wartakotalive.com",
              publish_date: "2026-08-31T12:34:00",
              url: "https://news.google.com/rss/articles/wartakota?oc=5",
            },
            {
              article_id: "unverified",
              title: "Habib Bahar dan Hercules",
              source: "Portal Tidak Dikenal",
              publish_date: "2026-08-31T12:35:00",
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Habib Bahar",
          schedule_query: "Habib Bahar",
          date_from: "2026-08-27",
          date_to: "2026-09-02",
          relevance_mode: "broad",
          preserve_unfiltered: true,
          dataset_require_all_terms: true,
          required_term_groups: [["habib bahar"]],
          media_only: true,
          official_media_domains: ["viva.co.id", "wartaekonomi.co.id", "tribunnews.com"],
          max_articles: 31,
          schedule_output_limit: 31,
          crawl_mode: "SCHEDULE_REFRESH",
        },
      },
    ) as { records: number; result: { articles: Array<{ article_id: string }> } };

    expect(normalized.records).toBe(3);
    expect(normalized.result.articles.map((article) => article.article_id)).toEqual([
      "viva",
      "warta-ekonomi",
      "wartakota",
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

  it("keeps recognized media publishers together with public accounts in broad results", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "tiktok",
        result: {
          posts: [
            {
              video_id: "kompas",
              caption: "Karhutla dibahas dalam laporan terbaru",
              username: "kompascom",
              play_count: 1_000_000,
              like_count: 100_000,
            },
            {
              video_id: "inews",
              caption: "Karhutla dibahas dalam laporan terbaru",
              username: "officialinews",
              play_count: 900_000,
              like_count: 90_000,
            },
            {
              video_id: "narasi",
              caption: "Karhutla dibahas dalam laporan terbaru",
              username: "narasinewsroom",
              play_count: 800_000,
              like_count: 80_000,
            },
            {
              video_id: "pikiran-rakyat",
              caption: "Karhutla dibahas dalam laporan terbaru",
              username: "pikiran_rakyat",
              play_count: 700_000,
              like_count: 70_000,
            },
            {
              video_id: "citizen",
              caption: "Warga merekam kabut Karhutla di sekitar rumah mereka",
              username: "warga_kalimantan",
              play_count: 8_000,
              like_count: 400,
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Karhutla",
          relevance_mode: "broad",
          media_only: false,
          exclude_official_media: true,
          max_posts: 5,
        },
      },
    ) as { records: number; result: { posts: Array<{ video_id: string }> } };

    expect(normalized.records).toBe(5);
    expect(normalized.result.posts.map((post) => post.video_id)).toEqual(
      expect.arrayContaining(["kompas", "inews", "narasi", "pikiran-rakyat", "citizen"]),
    );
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
      "likes",
      "discussion",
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

  it("keeps only Instagram candidates with at least 80 comments", () => {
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

    expect(ranked.map((post) => post.id)).toEqual(["healthy"]);
    expect(ranked[0]).toMatchObject({
      quality_tier: "HIGH",
      engagement_unknown: false,
      ranking_strategy: "instagram_general_search_v4",
    });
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
          comment_count: 114,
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

    expect(ranked.map((item) => item.id)).toEqual(["contextual"]);
  });

  it("keeps validated Twitter aliases and rejects a viral bare-name match", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        {
          tweet_id: "exact",
          platform: "twitter",
          text: "Mayor Teddy menghadiri rapat kabinet",
          authorUsername: "setkab",
          like_count: 200,
        },
        ...["a", "b", "c"].map((suffix, index) => ({
          tweet_id: `alias-${suffix}`,
          platform: "twitter",
          text: `Seskab Teddy menyampaikan agenda kabinet ${index}`,
          authorUsername: `media-${suffix}`,
          like_count: 150 - index * 10,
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

  it("does not use zero-interaction Twitter posts as display filler", () => {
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

    expect(ranked).toHaveLength(0);
  });

  it("selects the requested Instagram limit from the full relevant pool by normalized engagement", () => {
    const candidates = Array.from({ length: 50 }, (_, index) => ({
      id: `instagram-${index}`,
      platform: "instagram",
      text:
        index < 25
          ? `Gibran membahas agenda pemerintahan nomor ${index}`
          : `Konser musik dan hiburan nomor ${index}`,
      authorUsername: `creator-${index}`,
      like_count: index < 10 ? 10_000 - index * 100 : 20 + index,
      comment_count: index < 10 ? 1_000 - index * 10 : 1,
      view_count: index < 10 ? 200_000 - index * 1_000 : 100,
    }));

    const ranked = rankGeneralSearchCandidatesWithDiagnostics(candidates, "Gibran", 10);

    expect(ranked.items).toHaveLength(10);
    expect(ranked.items.map((item) => item.id)).toEqual(
      expect.arrayContaining(Array.from({ length: 10 }, (_, index) => `instagram-${index}`)),
    );
    expect(ranked.diagnostics).toMatchObject({
      requestedLimit: 10,
      candidatePoolSize: 50,
      validCandidateCount: 25,
      rejectedIrrelevantCount: 25,
      finalSelectedCount: 10,
    });
  });

  it("treats the Instagram target as a maximum and rejects posts below 80 comments", () => {
    const candidates = Array.from({ length: 10 }, (_, index) => ({
      id: `instagram-comment-gate-${index}`,
      platform: "instagram",
      text: `Gibran membahas agenda pelayanan publik nomor ${index}`,
      authorUsername: `creator-${index}`,
      like_count: 1_000 - index,
      comment_count: index < 7 ? 80 + index : 79 - index,
      view_count: 10_000 - index,
    }));

    const ranked = rankGeneralSearchCandidatesWithDiagnostics(candidates, "Gibran", 10);

    expect(ranked.items).toHaveLength(7);
    expect(ranked.items.every((item) => Number(item.comment_count) >= 80)).toBe(true);
    expect(ranked.diagnostics).toMatchObject({
      requestedLimit: 10,
      finalSelectedCount: 7,
      selectionShortfall: 3,
      rejectedLowEngagementCount: 3,
    });
  });

  it("does not fill a Twitter quota with viral irrelevant candidates", () => {
    const candidates = [
      ...Array.from({ length: 4 }, (_, index) => ({
        tweet_id: `valid-${index}`,
        platform: "twitter",
        text: `Gibran membahas kebijakan pemerintah ${index}`,
        authorUsername: `reporter-${index}`,
        like_count: 100 + index,
        reply_count: 20 + index,
      })),
      ...Array.from({ length: 96 }, (_, index) => ({
        tweet_id: `viral-noise-${index}`,
        platform: "twitter",
        text: `Konser musik viral malam ini ${index}`,
        authorUsername: `viral-${index}`,
        like_count: 1_000_000,
        reply_count: 100_000,
      })),
    ];

    const ranked = rankGeneralSearchCandidatesWithDiagnostics(candidates, "Gibran", 10);

    expect(ranked.items).toHaveLength(4);
    expect(ranked.items.every((item) => String(item.tweet_id).startsWith("valid-"))).toBe(true);
    expect(ranked.diagnostics.rejectedIrrelevantCount).toBe(96);
    expect(ranked.diagnostics.finalSelectedCount).toBe(4);
  });

  it("keeps substantive zero-engagement Twitter data observable but excludes it from qualification", () => {
    const ranked = rankGeneralSearchCandidatesWithDiagnostics(
      [
        {
          tweet_id: "zero-substantive",
          platform: "twitter",
          text: "Prabowo menjelaskan agenda ketahanan pangan dalam rapat kabinet hari ini",
          authorUsername: "public-a",
          verified: true,
          like_count: 0,
          reply_count: 0,
          retweet_count: 0,
          quote_count: 0,
          view_count: 0,
        },
        {
          tweet_id: "engaged",
          platform: "twitter",
          text: "Prabowo menjelaskan agenda ketahanan pangan dalam rapat kabinet nasional",
          authorUsername: "public-b",
          like_count: 100,
          reply_count: 20,
          retweet_count: 10,
          quote_count: 3,
          view_count: 1_000,
        },
      ],
      "Prabowo",
      2,
    );

    expect(ranked.items.map((item) => item.tweet_id)).toEqual(["engaged"]);
    expect(ranked.diagnostics.qualifiedCandidateCount).toBe(1);
    expect(ranked.diagnostics.zeroEngagementCandidateCount).toBe(1);
    expect(ranked.diagnostics.tierDCount).toBe(1);
  });

  it("redistributes unavailable Twitter reach weight without treating it as zero engagement", () => {
    const [candidate] = rankGeneralSearchCandidates(
      [
        {
          tweet_id: "missing-views",
          platform: "twitter",
          text: "Prabowo menyampaikan kebijakan ekonomi dan pelayanan publik kepada masyarakat",
          authorUsername: "reporter",
          like_count: 100,
          reply_count: 10,
        },
      ],
      "Prabowo",
      1,
    );

    expect(candidate).toMatchObject({ tweet_id: "missing-views" });
    expect(candidate?.available_metrics).toEqual(expect.arrayContaining(["likes", "comments"]));
    expect(candidate?.available_metrics).not.toContain("views");
    expect(Number(candidate?.final_score)).toBeGreaterThan(0);
  });

  it("rejects an exact-keyword-only Twitter post with negligible analytical value", () => {
    const ranked = rankGeneralSearchCandidatesWithDiagnostics(
      [
        {
          tweet_id: "bare-keyword",
          platform: "twitter",
          text: "Prabowo",
          authorUsername: "noise",
          like_count: 0,
          reply_count: 0,
          view_count: 1,
        },
      ],
      "Prabowo",
      10,
    );

    expect(ranked.items).toHaveLength(0);
    expect(ranked.diagnostics.relevancePassCount).toBe(1);
    expect(ranked.diagnostics.rejectedLowQualityCount).toBe(1);
  });

  it("applies soft temporal diversity to comparable multi-day Twitter candidates", () => {
    const candidates = [
      ...Array.from({ length: 8 }, (_, index) => ({
        tweet_id: `recent-${index}`,
        platform: "twitter",
        text: `Prabowo membahas pelayanan publik dan agenda pemerintah nomor ${index}`,
        authorUsername: `recent-source-${index}`,
        like_count: 100,
        reply_count: 10,
        view_count: 1_000,
        created_at: `2026-08-22T10:${String(index).padStart(2, "0")}:00.000Z`,
      })),
      ...Array.from({ length: 3 }, (_, index) => ({
        tweet_id: `earlier-${index}`,
        platform: "twitter",
        text: `Prabowo membahas pelayanan publik dan agenda pemerintah daerah ${index}`,
        authorUsername: `earlier-source-${index}`,
        like_count: 100,
        reply_count: 10,
        view_count: 1_000,
        created_at: `2026-08-19T10:${String(index).padStart(2, "0")}:00.000Z`,
      })),
    ];

    const ranked = rankGeneralSearchCandidates(candidates, "Prabowo", 6);

    expect(ranked).toHaveLength(6);
    expect(new Set(ranked.map((item) => String(item.created_at).slice(0, 10))).size).toBe(2);
  });

  it("defaults to one Twitter post per creator when comparable alternatives exist", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        ...Array.from({ length: 8 }, (_, index) => ({
          tweet_id: `dominant-twitter-${index}`,
          platform: "twitter",
          text: `Prabowo membahas kebijakan publik dan agenda nasional nomor ${index}`,
          authorUsername: "dominant-twitter",
          like_count: 1_000 - index * 10,
          reply_count: 100 - index,
          view_count: 10_000 - index * 100,
        })),
        ...Array.from({ length: 4 }, (_, index) => ({
          tweet_id: `independent-twitter-${index}`,
          platform: "twitter",
          text: `Prabowo membahas kebijakan publik dari sumber independen ${index}`,
          authorUsername: `independent-twitter-${index}`,
          like_count: 995 - index * 10,
          reply_count: 99 - index,
          view_count: 9_950 - index * 100,
        })),
      ],
      "Prabowo",
      6,
    );
    const dominantCount = ranked.filter(
      (item) => item.authorUsername === "dominant-twitter",
    ).length;

    expect(ranked).toHaveLength(5);
    expect(dominantCount).toBe(1);
  });

  it("allows a second Twitter post when it materially outperforms every alternative", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        twitterCandidate("dominant-exception-a", 50_000, { authorUsername: "dominant" }),
        twitterCandidate("dominant-exception-b", 40_000, { authorUsername: "dominant" }),
        twitterCandidate("alternative-a", 150),
        twitterCandidate("alternative-b", 125),
        twitterCandidate("alternative-c", 100),
      ],
      "Prabowo",
      5,
    );
    const repeated = ranked.filter((item) => item.authorUsername === "dominant");

    expect(repeated).toHaveLength(2);
    expect(repeated[1]).toMatchObject({
      creator_diversity_exception: true,
      creator_diversity_exception_reason:
        "second post materially outperformed alternative candidates",
    });
  });

  it("does not double-count Twitter duplicates discovered in a later candidate batch", () => {
    const ranked = rankGeneralSearchCandidatesWithDiagnostics(
      [
        {
          tweet_id: "duplicate-id",
          url: "https://x.com/source/status/1",
          platform: "twitter",
          text: "Prabowo membahas agenda pangan dan pelayanan publik nasional",
          authorUsername: "source",
          like_count: 150,
          reply_count: 5,
        },
        {
          tweet_id: "duplicate-id",
          url: "https://twitter.com/source/status/1?ref=duplicate",
          platform: "twitter",
          text: "Prabowo membahas agenda pangan dan pelayanan publik nasional",
          authorUsername: "source",
          like_count: 150,
          reply_count: 5,
          asre_candidate_pool_round: 2,
        },
        {
          tweet_id: "unique-id",
          url: "https://x.com/source-b/status/2",
          platform: "twitter",
          text: "Prabowo menjelaskan kebijakan ekonomi dan ketahanan pangan nasional",
          authorUsername: "source-b",
          like_count: 120,
          reply_count: 4,
          asre_candidate_pool_round: 2,
        },
      ],
      "Prabowo",
      10,
    );

    expect(ranked.items).toHaveLength(2);
    expect(ranked.diagnostics.rejectedDuplicateCount).toBe(1);
    expect(ranked.diagnostics.expansionRounds).toBe(2);
  });

  it("removes verified zero-engagement posts from display when stronger relevant candidates fill the target", () => {
    const candidates = [
      ...Array.from({ length: 10 }, (_, index) => ({
        id: `strong-${index}`,
        platform: "instagram",
        text: `Gibran membahas pelayanan publik ${index}`,
        authorUsername: `source-${index}`,
        like_count: 100 + index,
        comment_count: 109 + index,
        view_count: 1_000 + index,
      })),
      ...Array.from({ length: 5 }, (_, index) => ({
        id: `zero-${index}`,
        platform: "instagram",
        text: `Gibran membahas pelayanan publik tanpa interaksi ${index}`,
        authorUsername: `zero-source-${index}`,
        like_count: 0,
        comment_count: 0,
        view_count: 0,
      })),
    ];

    const ranked = rankGeneralSearchCandidatesWithDiagnostics(candidates, "Gibran", 10);

    expect(ranked.items).toHaveLength(10);
    expect(ranked.items.every((item) => String(item.id).startsWith("strong-"))).toBe(true);
    expect(ranked.diagnostics.zeroEngagementRemovedFromDisplayCount).toBe(5);
  });

  it("does not use missing Instagram metrics to fill a requested result quota", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        {
          id: "unknown",
          platform: "instagram",
          text: "Gibran membahas pelayanan publik tanpa metrik tersedia",
          authorUsername: "unknown-source",
        },
        {
          id: "zero",
          platform: "instagram",
          text: "Gibran membahas pelayanan publik dengan metrik nol",
          authorUsername: "zero-source",
          like_count: 0,
          comment_count: 0,
          view_count: 0,
        },
      ],
      "Gibran",
      1,
    );

    expect(ranked).toHaveLength(0);
  });

  it("keeps an evidence-backed resolver alias valid through final Twitter ranking", () => {
    const candidates = ["media-a", "media-b", "media-c"].map((authorUsername, index) => ({
      tweet_id: `alias-${index}`,
      platform: "twitter",
      text: `Seskab Teddy menjelaskan agenda kabinet ${index}`,
      authorUsername,
      like_count: 100 - index,
      reply_count: 10 - index,
    }));

    const ranked = rankGeneralSearchCandidates(candidates, "Mayor Teddy", 10);

    expect(ranked).toHaveLength(3);
    expect(ranked.every((item) => item.matched_entity === "seskab teddy")).toBe(true);
  });

  it("selects E-A/B/C before weak and zero engagement without filling the quota", () => {
    const eligible = Array.from({ length: 10 }, (_, index) =>
      twitterCandidate(`eligible-${index}`, (index + 1) * 100),
    );
    const tierD = Array.from({ length: 20 }, (_, index) => twitterCandidate(`zero-${index}`, 0));

    const ranked = rankGeneralSearchCandidatesWithDiagnostics(
      [...eligible, ...tierD],
      "Prabowo",
      10,
    );

    expect(ranked.items).toHaveLength(8);
    expect(ranked.items.every((item) => Number(item.like_count) > 0)).toBe(true);
    expect(
      ranked.diagnostics.engagementACount +
        ranked.diagnostics.engagementBCount +
        ranked.diagnostics.engagementCCount,
    ).toBe(8);
    expect(ranked.diagnostics.engagementZCount).toBe(20);
    expect(ranked.diagnostics.finalSelectedCount).toBe(8);
  });

  it("returns nine useful Twitter candidates instead of adding Tier D filler", () => {
    const eligible = Array.from({ length: 9 }, (_, index) =>
      twitterCandidate(`useful-${index}`, (index + 1) * 100),
    );
    const tierD = Array.from({ length: 20 }, (_, index) => twitterCandidate(`filler-${index}`, 0));

    const ranked = rankGeneralSearchCandidatesWithDiagnostics(
      [...eligible, ...tierD],
      "Prabowo",
      10,
    );

    expect(ranked.items).toHaveLength(7);
    expect(ranked.diagnostics.engagementZCount).toBe(20);
    expect(ranked.diagnostics.finalSelectedCount).toBe(7);
  });

  it("treats null and verified zero Twitter metrics differently without granting either an advantage", () => {
    const ranked = rankGeneralSearchCandidatesWithDiagnostics(
      [
        twitterCandidate("unknown", null),
        twitterCandidate("verified-zero", 0),
        twitterCandidate("known-engagement", 100),
      ],
      "Prabowo",
      10,
    );

    expect(ranked.items.map((item) => item.tweet_id)).toEqual(["known-engagement"]);
    expect(ranked.diagnostics.engagementUnknownCount).toBe(1);
    expect(ranked.diagnostics.engagementZCount).toBe(1);
    expect(ranked.diagnostics.zeroEngagementCandidateCount).toBe(1);
  });

  it("separates high content quality from low absolute Twitter engagement", () => {
    const ranked = rankGeneralSearchCandidatesWithDiagnostics(
      [
        twitterCandidate("high-absolute", 25_795, {
          reply_count: 418,
          retweet_count: 11_948,
          quote_count: 1_444,
          view_count: 379_655,
        }),
        twitterCandidate("low-absolute", 11, {
          reply_count: 3,
          retweet_count: 4,
          quote_count: 0,
          view_count: 415,
        }),
        ...Array.from({ length: 8 }, (_, index) =>
          twitterCandidate(`cohort-${index}`, 1 + index, {
            reply_count: index % 2,
            retweet_count: 0,
            quote_count: 0,
            view_count: 100 + index * 20,
          }),
        ),
      ],
      "Prabowo",
      10,
    );
    const high = ranked.items.find((item) => item.tweet_id === "high-absolute");
    expect(high).toMatchObject({ content_quality: "Q-A", engagement_strength: "E-A" });
    expect(ranked.items.map((item) => item.tweet_id)).not.toContain("low-absolute");
    expect(ranked.diagnostics.rejectedLowEngagementCount).toBeGreaterThan(0);
    expect(ranked.items[0]?.tweet_id).toBe("high-absolute");
  });

  it("uses small-sample protection and lowers confidence for partial metrics", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        {
          tweet_id: "partial",
          platform: "twitter",
          text: "Prabowo membahas kebijakan publik dan agenda pemerintahan nasional",
          authorUsername: "partial-source",
          like_count: 500,
        },
        twitterCandidate("complete", 1_000),
      ],
      "Prabowo",
      10,
    );
    const partial = ranked.find((item) => item.tweet_id === "partial");

    expect(partial).toMatchObject({
      small_sample_mode: true,
      engagement_confidence_class: "LOW",
    });
    expect(Number(partial?.engagement_confidence)).toBeLessThan(50);
  });

  it("does not promote tiny-view high-rate or high-reach low-interaction tweets to E-A", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        twitterCandidate("tiny-view-rate", 5, {
          reply_count: 3,
          retweet_count: 2,
          quote_count: 0,
          view_count: 100,
        }),
        twitterCandidate("large-reach-low-interaction", 1, {
          reply_count: 0,
          retweet_count: 0,
          quote_count: 0,
          view_count: 100_000,
        }),
        twitterCandidate("healthy", 1_000, {
          reply_count: 100,
          retweet_count: 80,
          quote_count: 20,
          view_count: 50_000,
        }),
      ],
      "Prabowo",
      10,
    );

    expect(ranked.find((item) => item.tweet_id === "tiny-view-rate")?.engagement_strength).not.toBe(
      "E-A",
    );
    expect(
      ranked.find((item) => item.tweet_id === "large-reach-low-interaction")?.engagement_strength,
    ).not.toBe("E-A");
    expect(ranked[0]?.tweet_id).toBe("healthy");
  });

  it("keeps Twitter ranking deterministic for the same input", () => {
    const candidates = Array.from({ length: 20 }, (_, index) =>
      twitterCandidate(`deterministic-${index}`, 2_000 - index * 50),
    );
    const first = rankGeneralSearchCandidates(candidates, "Prabowo", 10).map(
      (item) => item.tweet_id,
    );
    const second = rankGeneralSearchCandidates(candidates, "Prabowo", 10).map(
      (item) => item.tweet_id,
    );

    expect(second).toEqual(first);
  });

  it("keeps fresh and Dataset Center Twitter candidates under the same tier and ranking policy", () => {
    const ranked = rankGeneralSearchCandidates(
      [
        twitterCandidate("fresh-low", 10, { retrievalLayer: "FRESH" }),
        twitterCandidate("stored-high", 1_000, { retrievalLayer: "DATASET_CENTER" }),
      ],
      "Prabowo",
      2,
    );

    expect(ranked.map((item) => item.tweet_id)).toEqual(["stored-high"]);
  });

  it("handles all-zero, requested one, and requested above availability as upper-bound selection", () => {
    const allZero = rankGeneralSearchCandidates(
      Array.from({ length: 5 }, (_, index) => twitterCandidate(`all-zero-${index}`, 0)),
      "Prabowo",
      10,
    );
    const threeUseful = [1, 2, 3].map((value) =>
      twitterCandidate(`available-${value}`, value * 100),
    );

    expect(allZero).toHaveLength(0);
    expect(rankGeneralSearchCandidates(threeUseful, "Prabowo", 1)).toHaveLength(1);
    expect(rankGeneralSearchCandidates(threeUseful, "Prabowo", 10)).toHaveLength(3);
  });

  it("keeps every relevant low-engagement social post in inclusive Schedule selection", () => {
    const ranked = rankGeneralSearchCandidatesWithDiagnostics(
      [
        {
          id: "instagram-hashtag",
          platform: "instagram",
          caption: "Update lapangan #karhutlariau",
          authorUsername: "warga-riau",
          url: "https://instagram.com/p/hashtag",
          like_count: 0,
          comment_count: 0,
          view_count: 0,
        },
        {
          id: "instagram-media",
          platform: "instagram",
          caption: "Karhutla Riau",
          authorUsername: "detikcom",
          url: "https://instagram.com/p/media",
          like_count: 0,
          comment_count: 0,
          view_count: 0,
        },
        {
          tweet_id: "twitter-short",
          platform: "twitter",
          text: "Karhutla Riau",
          authorUsername: "laporan-riau",
          url: "https://x.com/laporan-riau/status/1",
          like_count: 0,
          reply_count: 0,
          view_count: 0,
        },
        {
          tweet_id: "twitter-duplicate",
          platform: "twitter",
          text: "Karhutla Riau",
          authorUsername: "laporan-riau",
          url: "https://x.com/laporan-riau/status/1",
          like_count: 10,
        },
        {
          id: "unrelated",
          platform: "instagram",
          caption: "Karhutla Kalimantan",
          url: "https://instagram.com/p/unrelated",
        },
      ],
      "Karhutla Riau",
      10,
      [],
      { selectionPolicy: "inclusive" },
    );

    expect(ranked.items.map((item) => item.id ?? item.tweet_id)).toEqual(
      expect.arrayContaining(["instagram-hashtag", "instagram-media", "twitter-short"]),
    );
    expect(ranked.items).toHaveLength(3);
    expect(ranked.diagnostics).toMatchObject({
      finalSelectedCount: 3,
      rejectedDuplicateCount: 1,
      rejectedLowEngagementCount: 0,
      rejectedZeroEngagementCount: 0,
      zeroEngagementRemovedFromDisplayCount: 0,
      shortfallReason: "source exhausted after relevance and deduplication",
    });
  });

  it("keeps low-engagement Twitter evidence for Schedule collection", () => {
    const normalized = normalizeEngineResult(
      {
        platform: "twitter",
        result: {
          tweets: [
            {
              tweet_id: "schedule-twitter-1",
              content: "Sungai Siak menjadi perhatian warga Pekanbaru hari ini",
              created_at: "2026-08-29T04:30:00.000Z",
              lang: "id",
              author: { username: "laporan-riau" },
              stats: { like_count: 0, reply_count: 0, retweet_count: 0, view_count: 12 },
            },
            {
              tweet_id: "schedule-twitter-2",
              content: "Pemantauan kualitas air Sungai Siak terus dilakukan",
              created_at: "2026-08-28T04:30:00.000Z",
              lang: "id",
              author: { username: "info-riau" },
              stats: { like_count: 1, reply_count: 0, retweet_count: 0, view_count: 35 },
            },
          ],
        },
      },
      {
        actor: "twitter_search_tweets",
        params: {
          keyword: "Sungai Siak",
          schedule_query: "Sungai Siak",
          schedule_output_limit: 5,
          asre_requested_output: 5,
          limit: 120,
          relevance_mode: "broad",
          media_only: false,
          dataset_require_all_terms: true,
          required_term_groups: [["sungai"], ["siak"]],
          date_from: "2026-08-01",
          date_to: "2026-08-30",
        },
      },
    ) as { records: number; result: { tweets: Array<{ tweet_id: string }> } };

    expect(normalized.records).toBe(2);
    const ids = normalized.result.tweets.map((tweet) => tweet.tweet_id);
    expect(ids).toEqual(expect.arrayContaining(["schedule-twitter-1", "schedule-twitter-2"]));
    expect(ids[0]).toBe("schedule-twitter-1");
  });

  it("applies a soft creator diversity penalty without banning strong repeated accounts", () => {
    const candidates = [
      ...Array.from({ length: 20 }, (_, index) => ({
        id: `dominant-${index}`,
        platform: "instagram",
        text: `Gibran menyampaikan program pemerintah ${index}`,
        authorUsername: "dominant-account",
        like_count: 20_000 - index * 100,
        comment_count: 1_000 - index * 5,
      })),
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `diverse-${index}`,
        platform: "instagram",
        text: `Gibran menyampaikan program pemerintah dari sumber ${index}`,
        authorUsername: `independent-${index}`,
        like_count: 15_000 - index * 100,
        comment_count: 700 - index * 5,
      })),
    ];

    const ranked = rankGeneralSearchCandidates(candidates, "Gibran", 10);
    const dominantCount = ranked.filter(
      (item) => item.authorUsername === "dominant-account",
    ).length;

    expect(ranked).toHaveLength(10);
    expect(dominantCount).toBeGreaterThan(1);
    expect(dominantCount).toBeLessThan(10);
    expect(ranked.some((item) => Number(item.diversity_penalty) > 0)).toBe(true);
  });

  it("regresses the Karhutla Twitter sample without admitting very-low-engagement filler", () => {
    const candidate = (
      id: string,
      authorUsername: string,
      likes: number,
      comments: number,
      views: number,
      shares: number,
      quotes: number,
    ) => ({
      tweet_id: id,
      platform: "twitter",
      text: `Laporan penanganan karhutla dan kebakaran hutan Indonesia ${id}`,
      authorUsername,
      like_count: likes,
      reply_count: comments,
      view_count: views,
      retweet_count: shares,
      quote_count: quotes,
      created_at: "2026-08-21T12:00:00.000Z",
    });
    const ranked = rankGeneralSearchCandidatesWithDiagnostics(
      [
        candidate("ruscsell", "Ruscsell", 28_194, 443, 421_896, 13_070, 1_520),
        candidate("serabutannn", "serabutannn", 9_390, 92, 250_197, 7_837, 212),
        candidate("divhumas", "DivHumas_Polri", 412, 212, 64_108, 63, 35),
        candidate("lambe-1", "LambeSahamjja", 924, 195, 34_662, 86, 243),
        candidate("lambe-2", "LambeSahamjja", 1_392, 298, 106_359, 182, 262),
        candidate("hamster", "hamsterbacod", 17, 8, 864, 5, 0),
        candidate("lex", "LexMarteg", 12, 7, 585, 6, 3),
        candidate("sumatera", "indepenSumatera", 36, 1, 1_132, 25, 1),
        candidate("lampung", "lampunggehh", 15, 1, 733, 12, 1),
      ],
      "karhutla",
      10,
    );

    expect(ranked.items.slice(0, 2).map((item) => item.authorUsername)).toEqual(
      expect.arrayContaining(["Ruscsell", "serabutannn"]),
    );
    expect(ranked.items.map((item) => item.authorUsername)).not.toEqual(
      expect.arrayContaining(["hamsterbacod", "LexMarteg", "indepenSumatera", "lampunggehh"]),
    );
    expect(ranked.items.filter((item) => item.authorUsername === "LambeSahamjja")).toHaveLength(1);
    expect(ranked.items.length).toBeGreaterThanOrEqual(4);
    expect(ranked.items.length).toBeLessThanOrEqual(8);
    expect(ranked.items[0]).toMatchObject({
      engagement: { interaction: 43_227 },
      ranking: {
        tier: "E-A",
        creatorDiversityPenalty: expect.any(Number),
        temporalDiversityPenalty: expect.any(Number),
        selectionScore: expect.any(Number),
      },
    });
    expect(ranked.diagnostics).toMatchObject({
      requestedLimit: 10,
      finalSelectedCount: ranked.items.length,
      selectionShortfall: 10 - ranked.items.length,
      rejectedCreatorDiversityCount: 1,
      shortfallReason:
        "remaining candidates did not meet creator diversity or minimum engagement/quality threshold",
    });
    expect(ranked.diagnostics.rejectedLowEngagementCount).toBeGreaterThanOrEqual(4);
  });

  it("uses the requested output as an upper bound while normalizing a larger Twitter pool", () => {
    const normalized = normalizeEngineResult(
      {
        status: "completed",
        platform: "twitter",
        result: [
          twitterCandidate("strong-a", 5_000),
          twitterCandidate("strong-b", 4_000),
          twitterCandidate("weak", 1, { view_count: 50 }),
        ],
      },
      {
        actor: "twitter_search_tweets",
        params: {
          keyword: "Prabowo",
          relevance_mode: "broad",
          asre_requested_output: 2,
          limit: 50,
        },
      },
    ) as { normalizerVersion: number; records: number; result: Array<Record<string, unknown>> };

    expect(normalized.normalizerVersion).toBe(28);
    expect(normalized.records).toBe(2);
    expect(normalized.result.map((item) => item.tweet_id)).toEqual(["strong-a", "strong-b"]);
  });

  it.each([5, 10, 20, 50])("uses the dynamic requested limit %i", (limit) => {
    const candidates = Array.from({ length: 60 }, (_, index) => ({
      tweet_id: `dynamic-${index}`,
      platform: "twitter",
      text: `Gibran membahas pelayanan publik ${index}`,
      authorUsername: `source-${index}`,
      like_count: 1_000 - index,
      reply_count: 100 - index,
    }));

    expect(rankGeneralSearchCandidates(candidates, "Gibran", limit)).toHaveLength(limit);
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

  it("keeps valid zero-engagement posts in Dataset Center harvest output", () => {
    const date = new Date().toISOString();
    const normalized = normalizeEngineResult(
      {
        platform: "instagram",
        result: {
          posts: [
            {
              post_id: "zero-engagement",
              caption: "Haji Isam menghadiri kegiatan publik hari ini",
              url: "https://www.instagram.com/p/zero-engagement/",
              taken_at: date,
              like_count: 0,
              comment_count: 0,
              view_count: 0,
            },
          ],
        },
      },
      {
        actor: "keyword_search",
        params: {
          keyword: "Haji Isam",
          max_posts: 50,
          media_only: false,
          relevance_mode: "broad",
          preserve_unfiltered: true,
          lookback_days: 1,
        },
      },
    ) as { records: number; result: { posts: Array<Record<string, unknown>> } };

    expect(normalized.records).toBe(1);
    expect(normalized.result.posts).toEqual([
      expect.objectContaining({
        post_id: "zero-engagement",
        like_count: 0,
        comment_count: 0,
      }),
    ]);
  });
});
