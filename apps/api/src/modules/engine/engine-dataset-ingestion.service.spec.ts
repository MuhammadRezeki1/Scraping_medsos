import type { PrismaService } from "../../database/prisma.service";
import { EngineDatasetIngestionService } from "./engine-dataset-ingestion.service";

describe("EngineDatasetIngestionService", () => {
  it("persists a valid post even when every engagement metric is zero", async () => {
    const upsert = jest.fn().mockResolvedValue({ id: "post-zero" });
    const service = new EngineDatasetIngestionService({
      datasetPost: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        upsert,
      },
      datasetSnapshot: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
    } as unknown as PrismaService);

    await expect(
      (
        service as unknown as {
          ingestPost(input: Record<string, unknown>): Promise<string>;
        }
      ).ingestPost({
        workspaceId: "workspace-1",
        platform: "instagram",
        keywordId: "keyword-1",
        masterTopicId: "topic-1",
        sourceUsername: null,
        sourceName: null,
        allowPublicSocial: true,
        record: {
          post_id: "zero-1",
          caption: "Posting valid tanpa engagement minimum",
          url: "https://www.instagram.com/p/zero-1/",
          like_count: 0,
          comment_count: 0,
          view_count: 0,
          share_count: 0,
        },
      }),
    ).resolves.toBe("created");
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          likeCount: 0n,
          commentCount: 0n,
          viewCount: 0n,
          shareCount: 0n,
        }),
      }),
    );
  });

  it("reads adaptive batch telemetry without exposing the full engine envelope", () => {
    const service = new EngineDatasetIngestionService({} as PrismaService);
    const retrieval = (
      service as unknown as {
        commentRetrieval(
          value: unknown,
          records: Array<Record<string, unknown>>,
        ): Record<string, unknown>;
      }
    ).commentRetrieval(
      {
        result: {
          comments: [{ id: "comment-1", text: "Komentar valid" }],
          adaptive_retrieval: {
            batch_count: 3,
            batch_size: 20,
            candidate_count: 60,
            quality_count: 57,
            duplicate_count: 3,
            stop_reason: "source_exhausted",
          },
        },
      },
      [],
    );

    expect(retrieval).toEqual(
      expect.objectContaining({
        batch_count: 3,
        candidate_count: 60,
        quality_count: 57,
        duplicate_count: 3,
        stop_reason: "source_exhausted",
      }),
    );
  });

  it("links scheduler comments to their Dataset post by URL", async () => {
    const findFirst = jest.fn(async () => ({ id: "dataset-post-1" }));
    const upsert = jest.fn(async () => undefined);
    const deleteMany = jest.fn(async () => undefined);
    const service = new EngineDatasetIngestionService({
      datasetPost: { findFirst },
      datasetComment: { upsert, deleteMany },
    } as unknown as PrismaService);

    await service.ingestCompleted({
      workspaceId: "workspace-1",
      platform: "instagram",
      jobInput: {
        actor: "post_comments",
        params: { post_url: "https://www.instagram.com/p/ABC/?utm_source=test" },
      },
      output: {
        result: [{ id: "comment-1", text: "Komentar publik", like_count: 10 }],
      },
    });

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: "workspace-1",
          platform: "instagram",
        }),
      }),
    );
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ datasetPostId: "dataset-post-1" }),
      }),
    );
  });

  it("links Instagram Reels comments by reel_url", async () => {
    const findFirst = jest.fn(async () => ({ id: "dataset-reel-1" }));
    const upsert = jest.fn(async () => undefined);
    const deleteMany = jest.fn(async () => undefined);
    const service = new EngineDatasetIngestionService({
      datasetPost: { findFirst },
      datasetComment: { upsert, deleteMany },
    } as unknown as PrismaService);

    await service.ingestCompleted({
      workspaceId: "workspace-1",
      platform: "instagram",
      jobInput: {
        actor: "reels_comments",
        params: { reel_url: "https://www.instagram.com/reel/ABC/?utm_source=test" },
      },
      output: {
        result: [{ id: "comment-reel-1", text: "Komentar Reels", like_count: 8 }],
      },
    });

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: "workspace-1",
          platform: "instagram",
        }),
      }),
    );
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ datasetPostId: "dataset-reel-1" }),
      }),
    );
  });

  it("links Twitter replies by tweet_id when a URL is absent", async () => {
    const findFirst = jest.fn(async () => ({ id: "dataset-tweet-1" }));
    const upsert = jest.fn(async () => undefined);
    const deleteMany = jest.fn(async () => undefined);
    const service = new EngineDatasetIngestionService({
      datasetPost: { findFirst },
      datasetComment: { upsert, deleteMany },
    } as unknown as PrismaService);

    await service.ingestCompleted({
      workspaceId: "workspace-1",
      platform: "twitter",
      jobInput: {
        actor: "twitter_tweet_replies",
        params: { tweet_id: "123456789" },
      },
      output: {
        result: [{ reply_tweet_id: "reply-1", content: "Balasan publik", like_count: 4 }],
      },
    });

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: "workspace-1",
          platform: "twitter",
          OR: expect.arrayContaining([
            { externalId: "123456789" },
            { sourceUrl: { contains: "123456789" } },
          ]),
        }),
      }),
    );
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ datasetPostId: "dataset-tweet-1" }),
      }),
    );
  });

  it("extracts Instagram posts from the public result item envelope", () => {
    const service = new EngineDatasetIngestionService({} as PrismaService);
    const records = (
      service as unknown as {
        records(value: unknown): Array<Record<string, unknown>>;
      }
    ).records({
      result: [
        {
          item: {
            type: "hashtag_search",
            posts: [
              {
                post_id: "3908407746201074889",
                caption: "Berita dari media resmi",
                url: "https://www.instagram.com/reel/example/",
                owner: {
                  username: "detikcom",
                  profile_pic_url: "https://example.com/avatar.jpg",
                },
                thumbnail_url: "https://example.com/thumbnail.jpg",
              },
            ],
          },
        },
      ],
    });

    expect(records).toHaveLength(1);
    expect(records[0]?.post_id).toBe("3908407746201074889");
  });

  it("maps a profile_summary result back to existing Instagram posts", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 3 });
    const service = new EngineDatasetIngestionService({
      datasetPost: { updateMany },
      datasetKeyword: { updateMany: jest.fn() },
    } as unknown as PrismaService);

    await service.ingestCompleted({
      workspaceId: "workspace-1",
      platform: "instagram",
      jobInput: { actor: "profile_summary", params: { username: "detikcom" } },
      output: {
        result: {
          type: "profile_summary",
          profile: {
            username: "detikcom",
            full_name: "detikcom",
            biography: "Media Indonesia",
            profile_pic_url_hd: "https://example.com/detik.jpg",
            is_verified: true,
          },
          statistics: { followers_count: 12_000_000 },
        },
      },
    });

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: "workspace-1",
          platform: "instagram",
        }),
        data: expect.objectContaining({
          authorAvatarUrl: "https://example.com/detik.jpg",
          verified: true,
          followerCount: 12_000_000n,
        }),
      }),
    );
  });

  it("maps Instagram taken_at into postedAt", () => {
    const service = new EngineDatasetIngestionService({} as PrismaService);
    const mapped = (
      service as unknown as {
        mapPost(
          platform: string,
          record: Record<string, unknown>,
          fallbackUsername: string | null,
          fallbackName: string | null,
        ): { postedAt: Date | null };
      }
    ).mapPost(
      "instagram",
      {
        caption: "Tunjangan kinerja TNI",
        taken_at: 1_785_459_522,
      },
      "republikaonline",
      "Republika",
    );

    expect(mapped.postedAt?.toISOString()).toBe("2026-07-31T00:58:42.000Z");
  });

  it("maps News publish_date into postedAt", () => {
    const service = new EngineDatasetIngestionService({} as PrismaService);
    const mapped = (
      service as unknown as {
        mapPost(
          platform: string,
          record: Record<string, unknown>,
          fallbackUsername: string | null,
          fallbackName: string | null,
        ): { postedAt: Date | null };
      }
    ).mapPost(
      "news",
      {
        title: "MK memutuskan anggaran MBG dipisahkan",
        publish_date: "2026-07-30T08:11:24",
        publish_ts: 1_785_399_084,
      },
      null,
      "Kompas.com",
    );

    expect(mapped.postedAt?.toISOString()).toBe("2026-07-30T08:11:24.000Z");
  });

  it("maps view metrics from nested TikTok and X statistics variants", () => {
    const service = new EngineDatasetIngestionService({} as PrismaService);
    const mapPost = (
      service as unknown as {
        mapPost(
          platform: string,
          record: Record<string, unknown>,
          fallbackUsername: string | null,
          fallbackName: string | null,
        ): { viewCount: bigint };
      }
    ).mapPost.bind(service);

    expect(
      mapPost(
        "tiktok",
        { description: "Berita", video: { statistics: { play_count: 125_400 } } },
        "detikcom",
        "Detik",
      ).viewCount,
    ).toBe(125_400n);
    expect(
      mapPost(
        "twitter",
        { text: "Berita", raw: { metrics: { impressionCount: 42_300 } } },
        "detikcom",
        "Detik",
      ).viewCount,
    ).toBe(42_300n);
  });

  it("maps TikTok thumbnails from raw and nested cover variants", () => {
    const service = new EngineDatasetIngestionService({} as PrismaService);
    const mapPost = (
      service as unknown as {
        mapPost(
          platform: string,
          record: Record<string, unknown>,
          fallbackUsername: string | null,
          fallbackName: string | null,
        ): { thumbnailUrl: string | null };
      }
    ).mapPost.bind(service);

    expect(
      mapPost(
        "tiktok",
        {
          description: "Berita",
          raw: {
            video: {
              cover: { url_list: ["https://cdn.tiktok.test/raw-cover.jpg"] },
            },
          },
        },
        "detikcom",
        "Detik",
      ).thumbnailUrl,
    ).toBe("https://cdn.tiktok.test/raw-cover.jpg");
    expect(
      mapPost(
        "tiktok",
        {
          description: "Berita",
          video: { dynamicCover: "https://cdn.tiktok.test/dynamic-cover.jpg" },
        },
        "detikcom",
        "Detik",
      ).thumbnailUrl,
    ).toBe("https://cdn.tiktok.test/dynamic-cover.jpg");
  });

  it("maps Twitter photo and video thumbnails from nested media metadata", () => {
    const service = new EngineDatasetIngestionService({} as PrismaService);
    const mapPost = (
      service as unknown as {
        mapPost(
          platform: string,
          record: Record<string, unknown>,
          fallbackUsername: string | null,
          fallbackName: string | null,
        ): { thumbnailUrl: string | null; mediaType: string | null };
      }
    ).mapPost.bind(service);

    expect(
      mapPost(
        "twitter",
        {
          text: "Tweet dengan video",
          media: {
            videos: [
              {
                thumbnailUrl: "https://pbs.twimg.com/amplify_video_thumb/123/img/example.jpg",
              },
            ],
          },
        },
        "detikcom",
        "Detik",
      ),
    ).toMatchObject({
      thumbnailUrl: "https://pbs.twimg.com/amplify_video_thumb/123/img/example.jpg",
      mediaType: "video",
    });
    expect(
      mapPost(
        "twitter",
        {
          text: "Tweet dengan foto",
          raw: {
            media: {
              photos: [{ url: "https://pbs.twimg.com/media/example.jpg" }],
            },
          },
        },
        "detikcom",
        "Detik",
      ),
    ).toMatchObject({
      thumbnailUrl: "https://pbs.twimg.com/media/example.jpg",
      mediaType: "image",
    });
    expect(
      mapPost(
        "twitter",
        {
          text: "Tweet dengan bentuk media aktual",
          media: [
            {
              type: "photo",
              media_url_https: "https://pbs.twimg.com/media/actual-shape.jpg",
            },
          ],
        },
        "detikcom",
        "Detik",
      ).thumbnailUrl,
    ).toBe("https://pbs.twimg.com/media/actual-shape.jpg");
  });

  it("maps Instagram image candidates and News image aliases", () => {
    const service = new EngineDatasetIngestionService({} as PrismaService);
    const mapPost = (
      service as unknown as {
        mapPost(
          platform: string,
          record: Record<string, unknown>,
          fallbackUsername: string | null,
          fallbackName: string | null,
        ): { thumbnailUrl: string | null };
      }
    ).mapPost.bind(service);

    expect(
      mapPost(
        "instagram",
        {
          caption: "Posting Instagram",
          image_versions2: {
            candidates: [{ url: "https://cdn.instagram.test/candidate.jpg" }],
          },
        },
        "mediaresmi",
        "Media Resmi",
      ).thumbnailUrl,
    ).toBe("https://cdn.instagram.test/candidate.jpg");
    expect(
      mapPost(
        "news",
        { title: "Berita", urlToImage: "https://news.test/lead.jpg" },
        null,
        "Media Resmi",
      ).thumbnailUrl,
    ).toBe("https://news.test/lead.jpg");
  });

  it("replaces an internal Instagram source label with the official media name", () => {
    const service = new EngineDatasetIngestionService({} as PrismaService);
    const mapped = (
      service as unknown as {
        mapPost(
          platform: string,
          record: Record<string, unknown>,
          fallbackUsername: string | null,
          fallbackName: string | null,
        ): { authorDisplayName: string | null };
      }
    ).mapPost(
      "instagram",
      {
        caption: "Program MBG menjadi perhatian publik",
        owner: { username: "beritasatu", full_name: "" },
        source: "priority_media_profile:beritasatu",
      },
      "beritasatu",
      "priority_media_profile:beritasatu",
    );

    expect(mapped.authorDisplayName).toBe("BeritaSatu");
  });

  it("does not create a duplicate snapshot when engagement metrics are unchanged", async () => {
    const snapshotCreate = jest.fn();
    const service = new EngineDatasetIngestionService({
      datasetPost: {
        upsert: jest.fn().mockResolvedValue({ id: "post-1" }),
      },
      datasetSnapshot: {
        findFirst: jest.fn().mockResolvedValue({
          likeCount: 10n,
          commentCount: 2n,
          viewCount: 100n,
          shareCount: 1n,
          bookmarkCount: 0n,
          followerCount: 1_000n,
        }),
        create: snapshotCreate,
      },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestPost(input: {
          workspaceId: string;
          platform: string;
          keywordId: string | null;
          masterTopicId: string | null;
          sourceUsername: string | null;
          sourceName: string | null;
          record: Record<string, unknown>;
        }): Promise<void>;
      }
    ).ingestPost({
      workspaceId: "workspace-1",
      platform: "instagram",
      keywordId: null,
      masterTopicId: "topic-1",
      sourceUsername: "detikcom",
      sourceName: "Detik",
      record: {
        post_id: "post-external-1",
        caption: "Tukin TNI menjadi perhatian publik",
        owner: {
          username: "detikcom",
          profile_pic_url: "https://example.com/detik.jpg",
          follower_count: 1_000,
        },
        like_count: 10,
        comment_count: 2,
        view_count: 100,
        share_count: 1,
      },
    });

    expect(snapshotCreate).not.toHaveBeenCalled();
  });

  it("preserves the same story on another platform and links it as a duplicate", async () => {
    const upsert = jest.fn().mockResolvedValue({ id: "instagram-copy" });
    const service = new EngineDatasetIngestionService({
      masterTopic: { findMany: jest.fn().mockResolvedValue([]) },
      datasetPost: {
        findFirst: jest.fn().mockResolvedValue({
          id: "twitter-original",
          platform: "twitter",
          externalId: "tweet-1",
          normalizedCaption: "bahlil menyampaikan kebijakan energi nasional terbaru",
          normalizedAuthor: "metrotv",
          likeCount: 10n,
          commentCount: 1n,
          viewCount: 100n,
          shareCount: 1n,
          bookmarkCount: 0n,
          quoteCount: 0n,
        }),
        upsert,
      },
      datasetSnapshot: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: "snapshot-1" }),
      },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestPost(input: {
          workspaceId: string;
          platform: string;
          keywordId: string | null;
          masterTopicId: string | null;
          sourceUsername: string | null;
          sourceName: string | null;
          record: Record<string, unknown>;
        }): Promise<void>;
      }
    ).ingestPost({
      workspaceId: "workspace-1",
      platform: "instagram",
      keywordId: null,
      masterTopicId: null,
      sourceUsername: "metrotv",
      sourceName: "Metro TV",
      record: {
        media_id: "instagram-1",
        url: "https://www.instagram.com/p/ABC/",
        caption: "Bahlil menyampaikan kebijakan energi nasional terbaru",
        owner_username: "metrotv",
        taken_at_iso: "2026-08-03T11:32:01Z",
      },
    });

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          platform: "instagram",
          duplicateOfId: "twitter-original",
        }),
      }),
    );
  });

  it("creates a new snapshot when engagement metrics change", async () => {
    const snapshotCreate = jest.fn().mockResolvedValue({ id: "snapshot-2" });
    const service = new EngineDatasetIngestionService({
      datasetPost: {
        upsert: jest.fn().mockResolvedValue({ id: "post-1" }),
      },
      datasetSnapshot: {
        findFirst: jest.fn().mockResolvedValue({
          likeCount: 9n,
          commentCount: 2n,
          viewCount: 100n,
          shareCount: 1n,
          bookmarkCount: 0n,
          followerCount: 1_000n,
        }),
        create: snapshotCreate,
      },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestPost(input: {
          workspaceId: string;
          platform: string;
          keywordId: string | null;
          masterTopicId: string | null;
          sourceUsername: string | null;
          sourceName: string | null;
          record: Record<string, unknown>;
        }): Promise<void>;
      }
    ).ingestPost({
      workspaceId: "workspace-1",
      platform: "instagram",
      keywordId: null,
      masterTopicId: "topic-1",
      sourceUsername: "detikcom",
      sourceName: "Detik",
      record: {
        post_id: "post-external-1",
        caption: "Tukin TNI menjadi perhatian publik",
        owner: {
          username: "detikcom",
          profile_pic_url: "https://example.com/detik.jpg",
          follower_count: 1_000,
        },
        like_count: 10,
        comment_count: 2,
        view_count: 100,
        share_count: 1,
      },
    });

    expect(snapshotCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        datasetPostId: "post-1",
        likeCount: 10n,
      }),
    });
  });

  it("does not erase persisted engagement when a refresh returns partial zero metrics", async () => {
    const upsert = jest.fn().mockResolvedValue({ id: "post-existing" });
    const snapshotCreate = jest.fn();
    const service = new EngineDatasetIngestionService({
      datasetPost: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue({
          id: "post-existing",
          likeCount: 25n,
          commentCount: 4n,
          viewCount: 500n,
          shareCount: 3n,
          bookmarkCount: 2n,
          quoteCount: 1n,
          followerCount: 2_000n,
        }),
        upsert,
      },
      datasetSnapshot: {
        findFirst: jest.fn().mockResolvedValue({
          likeCount: 25n,
          commentCount: 4n,
          viewCount: 500n,
          shareCount: 3n,
          bookmarkCount: 2n,
          quoteCount: 1n,
          followerCount: 2_000n,
        }),
        create: snapshotCreate,
      },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestPost(input: Record<string, unknown>): Promise<void>;
      }
    ).ingestPost({
      workspaceId: "workspace-1",
      platform: "tiktok",
      keywordId: "keyword-1",
      masterTopicId: "topic-1",
      sourceUsername: null,
      sourceName: null,
      allowPublicSocial: true,
      record: {
        video_id: "video-existing",
        description: "Karhutla Riau",
        url: "https://www.tiktok.com/@source/video/video-existing",
        diggCount: 0,
        commentCount: 0,
        playCount: 0,
        shareCount: 0,
      },
    });

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          likeCount: 25n,
          commentCount: 4n,
          viewCount: 500n,
          shareCount: 3n,
        }),
      }),
    );
    expect(snapshotCreate).not.toHaveBeenCalled();
  });

  it("keeps a keyword-scoped copy when the canonical post belongs to another keyword", async () => {
    const upsert = jest.fn().mockResolvedValue({ id: "keyword-copy" });
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce({
        id: "canonical-post",
        keywordId: "another-keyword",
        likeCount: 80n,
        commentCount: 8n,
        viewCount: 800n,
        shareCount: 4n,
        bookmarkCount: 2n,
        quoteCount: 1n,
        followerCount: 500n,
      })
      .mockResolvedValueOnce(null);
    const service = new EngineDatasetIngestionService({
      datasetPost: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique,
        upsert,
      },
      datasetSnapshot: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestPost(input: Record<string, unknown>): Promise<void>;
      }
    ).ingestPost({
      workspaceId: "workspace-1",
      platform: "tiktok",
      keywordId: "karhutla-riau",
      masterTopicId: "topic-1",
      sourceUsername: null,
      sourceName: null,
      allowPublicSocial: true,
      record: {
        video_id: "shared-video",
        description: "Karhutla Riau",
        url: "https://www.tiktok.com/@source/video/shared-video",
        diggCount: 0,
        commentCount: 0,
        playCount: 0,
        shareCount: 0,
      },
    });

    expect(findUnique).toHaveBeenCalledTimes(2);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId_platform_externalId: {
            workspaceId: "workspace-1",
            platform: "tiktok",
            externalId: expect.stringMatching(/^shared-video::kw:[a-f0-9]{12}$/),
          },
        },
        create: expect.objectContaining({
          keywordId: "karhutla-riau",
          duplicateOfId: "canonical-post",
          likeCount: 80n,
          viewCount: 800n,
        }),
      }),
    );
  });

  it("persists all 100 comments while marking only the ranked report subset", async () => {
    const upsert = jest.fn().mockResolvedValue({ id: "comment" });
    const deleteMany = jest.fn().mockResolvedValue({ count: 2 });
    const service = new EngineDatasetIngestionService({
      datasetComment: { upsert, deleteMany },
    } as unknown as PrismaService);
    const records = Array.from({ length: 100 }, (_, index) => ({
      id: `comment-${index + 1}`,
      text: `Komentar ${index + 1}`,
      like_count: index + 1,
      username: `user-${index + 1}`,
    }));

    await (
      service as unknown as {
        ingestComments(postId: string, values: Array<Record<string, unknown>>): Promise<void>;
      }
    ).ingestComments("post-1", records);

    expect(upsert).toHaveBeenCalledTimes(100);
    expect(upsert.mock.calls[99]?.[0]).toEqual(
      expect.objectContaining({
        create: expect.objectContaining({ externalId: "comment-100", likeCount: 100n }),
      }),
    );
    const selectedRows = upsert.mock.calls.filter(
      (call) => call[0].create.metadata.commentSelection.selected === true,
    );
    expect(selectedRows).toHaveLength(10);
    expect(deleteMany).not.toHaveBeenCalled();

    upsert.mockClear();
    await (
      service as unknown as {
        ingestComments(postId: string, values: Array<Record<string, unknown>>): Promise<void>;
      }
    ).ingestComments(
      "post-2",
      Array.from({ length: 100 }, (_, index) => ({
        id: `other-${index + 1}`,
        text: `Komentar posting kedua ${index + 1}`,
        like_count: 1_000 - index,
      })),
    );

    expect(upsert).toHaveBeenCalledTimes(100);
    expect(upsert.mock.calls.every((call) => call[0].create.datasetPostId === "post-2")).toBe(true);
  });

  it("persists all zero-like comments without marking any as Top Comment", async () => {
    const upsert = jest.fn().mockResolvedValue({ id: "comment" });
    const service = new EngineDatasetIngestionService({
      datasetComment: { upsert, deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestComments(postId: string, values: Array<Record<string, unknown>>): Promise<void>;
      }
    ).ingestComments(
      "post-zero",
      Array.from({ length: 100 }, (_, index) => ({
        id: `zero-${index}`,
        text: `Komentar nol ${index}`,
        like_count: 0,
      })),
    );

    expect(upsert).toHaveBeenCalledTimes(100);
    expect(
      upsert.mock.calls.filter(
        (call) => call[0].create.metadata.commentSelection.selected === true,
      ),
    ).toHaveLength(0);
  });

  it("deduplicates comment candidates before selecting the top ten", async () => {
    const upsert = jest.fn().mockResolvedValue({ id: "comment" });
    const service = new EngineDatasetIngestionService({
      datasetComment: { upsert, deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestComments(postId: string, values: Array<Record<string, unknown>>): Promise<void>;
      }
    ).ingestComments("post-1", [
      { id: "duplicate", text: "Komentar sama", like_count: 2 },
      { id: "duplicate", text: "Komentar sama", like_count: 20 },
      { id: "empty", text: "", like_count: 999 },
      { id: "unique", text: "Komentar lain", like_count: 10 },
    ]);

    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert.mock.calls[0]?.[0].create).toEqual(
      expect.objectContaining({ externalId: "duplicate", likeCount: 20n }),
    );
  });

  it("ranks Twitter replies using nested stats like counts", async () => {
    const upsert = jest.fn().mockResolvedValue({ id: "comment" });
    const service = new EngineDatasetIngestionService({
      datasetComment: { upsert, deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestComments(postId: string, values: Array<Record<string, unknown>>): Promise<void>;
      }
    ).ingestComments("tweet-1", [
      { reply_tweet_id: "low", content: "Balasan kecil", stats: { like_count: 2 } },
      { reply_tweet_id: "high", content: "Balasan populer", stats: { like_count: 250 } },
    ]);

    expect(
      upsert.mock.calls.find((call) => call[0].create.externalId === "high")?.[0].create,
    ).toEqual(expect.objectContaining({ externalId: "high", likeCount: 250n }));
  });

  it("does not ingest a social post from an account outside the official registry", async () => {
    const upsert = jest.fn();
    const service = new EngineDatasetIngestionService({
      datasetPost: { upsert },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestPost(input: {
          workspaceId: string;
          platform: string;
          keywordId: string | null;
          masterTopicId: string | null;
          sourceUsername: string | null;
          sourceName: string | null;
          record: Record<string, unknown>;
        }): Promise<void>;
      }
    ).ingestPost({
      workspaceId: "workspace-1",
      platform: "instagram",
      keywordId: null,
      masterTopicId: "topic-1",
      sourceUsername: null,
      sourceName: null,
      record: {
        post_id: "random-post",
        caption: "Tukin TNI",
        owner: { username: "akun_random" },
      },
    });

    expect(upsert).not.toHaveBeenCalled();
  });

  it("ingests a public social post when the scheduler uses general mode", async () => {
    const upsert = jest.fn().mockResolvedValue({ id: "post-public" });
    const service = new EngineDatasetIngestionService({
      datasetPost: { upsert, findFirst: jest.fn().mockResolvedValue(null) },
      datasetSnapshot: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: "snapshot-public" }),
      },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestPost(input: {
          workspaceId: string;
          platform: string;
          keywordId: string | null;
          masterTopicId: string | null;
          sourceUsername: string | null;
          sourceName: string | null;
          allowPublicSocial: boolean;
          record: Record<string, unknown>;
        }): Promise<void>;
      }
    ).ingestPost({
      workspaceId: "workspace-1",
      platform: "instagram",
      keywordId: null,
      masterTopicId: "topic-1",
      sourceUsername: null,
      sourceName: null,
      allowPublicSocial: true,
      record: {
        post_id: "random-post",
        caption: "Mahfud MD menyampaikan pendapat.",
        taken_at: 1_785_459_522,
        owner: { username: "akun_random" },
      },
    });

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ authorUsername: "akun_random", official: false }),
      }),
    );
  });

  it("ingests an Instagram post from an official registry alias", async () => {
    const upsert = jest.fn().mockResolvedValue({ id: "post-kumparan" });
    const service = new EngineDatasetIngestionService({
      datasetPost: {
        upsert,
        findFirst: jest.fn().mockResolvedValue(null),
      },
      datasetSnapshot: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: "snapshot-kumparan" }),
      },
    } as unknown as PrismaService);

    await (
      service as unknown as {
        ingestPost(input: {
          workspaceId: string;
          platform: string;
          keywordId: string | null;
          masterTopicId: string | null;
          sourceUsername: string | null;
          sourceName: string | null;
          record: Record<string, unknown>;
        }): Promise<void>;
      }
    ).ingestPost({
      workspaceId: "workspace-1",
      platform: "instagram",
      keywordId: null,
      masterTopicId: "topic-1",
      sourceUsername: "kumparancom",
      sourceName: "Kumparan",
      record: {
        post_id: "kumparan-post",
        caption: "Tukin TNI menjadi perhatian publik",
        taken_at: 1_785_459_522,
        owner: { username: "kumparancom" },
      },
    });

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          authorUsername: "kumparancom",
          authorDisplayName: "Kumparan",
          official: true,
        }),
        update: expect.objectContaining({ archivedAt: null }),
      }),
    );
  });

  it("extracts a Twitter card photo as the post thumbnail", () => {
    const service = new EngineDatasetIngestionService({} as PrismaService);
    const findNestedMediaUrl = (
      service as unknown as { findNestedMediaUrl(value: unknown): string | null }
    ).findNestedMediaUrl.bind(service);

    expect(
      findNestedMediaUrl({
        card: { photo: { url: "https://pbs.twimg.com/card_img/report.jpg" } },
      }),
    ).toBe("https://pbs.twimg.com/card_img/report.jpg");
  });

  it("preserves the engine error text when a dataset keyword enters retry", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new EngineDatasetIngestionService({
      datasetKeyword: {
        findFirst: jest.fn().mockResolvedValue({ retryCount: 0 }),
        updateMany,
      },
    } as unknown as PrismaService);

    await service.markFailed(
      "workspace-1",
      {
        actor: "twitter_search_tweets",
        params: { dataset_keyword_id: "keyword-1" },
      },
      "unable to open database file",
    );

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          errorMessage: "twitter_search_tweets: unable to open database file",
        }),
      }),
    );
  });
});
