import { DatasetService } from "./dataset.service";

describe("Dataset stored thumbnail mapper", () => {
  const service = new DatasetService({} as never, {} as never, {} as never, {} as never);
  const thumbnailFromStoredMetadata = (
    service as unknown as {
      thumbnailFromStoredMetadata(value: unknown): string | null;
    }
  ).thumbnailFromStoredMetadata.bind(service);

  it("recovers Instagram, Twitter, and News thumbnails from stored metadata", () => {
    expect(
      thumbnailFromStoredMetadata({
        image_versions2: { candidates: [{ url: "https://instagram.test/post.jpg" }] },
      }),
    ).toBe("https://instagram.test/post.jpg");
    expect(
      thumbnailFromStoredMetadata({
        raw: {
          url: "https://x.com/account/status/1",
          media: [{ media_url_https: "https://pbs.twimg.com/media/post.jpg" }],
        },
      }),
    ).toBe("https://pbs.twimg.com/media/post.jpg");
    expect(
      thumbnailFromStoredMetadata({
        raw: {
          card: { photo: { url: "https://pbs.twimg.com/card_img/article.jpg" } },
        },
      }),
    ).toBe("https://pbs.twimg.com/card_img/article.jpg");
    expect(thumbnailFromStoredMetadata({ urlToImage: "https://news.test/lead.jpg" })).toBe(
      "https://news.test/lead.jpg",
    );
  });

  it("does not mistake the original post URL for a thumbnail", () => {
    expect(
      thumbnailFromStoredMetadata({ raw: { url: "https://x.com/account/status/1" } }),
    ).toBeNull();
  });

  it("persists a recovered social thumbnail without changing post content", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const resolveForPost = jest
      .fn()
      .mockResolvedValue(`/api/v1/media/thumbnails/${"b".repeat(64)}.jpg`);
    const recoveryService = new DatasetService(
      { datasetPost: { updateMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      { resolveForPost } as never,
    );
    const resolveStoredThumbnail = (
      recoveryService as unknown as {
        resolveStoredThumbnail(
          workspaceId: string,
          item: {
            id: string;
            platform: string;
            sourceUrl: string | null;
            thumbnailUrl: string | null;
            metadata: unknown;
          },
        ): Promise<string | null>;
      }
    ).resolveStoredThumbnail.bind(recoveryService);

    const resolved = await resolveStoredThumbnail("workspace-1", {
      id: "post-1",
      platform: "twitter",
      sourceUrl: "https://x.com/omega/status/1",
      thumbnailUrl: null,
      metadata: { raw: { media: [{ media_url_https: "https://pbs.twimg.com/post.jpg" }] } },
    });

    expect(resolved).toMatch(/^\/api\/v1\/media\/thumbnails\/[a-f0-9]{64}\.jpg$/);
    expect(resolveForPost).toHaveBeenCalledWith(
      "twitter",
      null,
      "https://x.com/omega/status/1",
      "https://pbs.twimg.com/post.jpg",
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "post-1", workspaceId: "workspace-1", thumbnailUrl: null },
      data: { thumbnailUrl: resolved },
    });
  });

  it("keeps the original thumbnail when temporary recovery fails", async () => {
    const updateMany = jest.fn();
    const resolveForPost = jest.fn().mockResolvedValue(null);
    const recoveryService = new DatasetService(
      { datasetPost: { updateMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      { resolveForPost } as never,
    );
    const resolveStoredThumbnail = (
      recoveryService as unknown as {
        resolveStoredThumbnail(
          workspaceId: string,
          item: {
            id: string;
            platform: string;
            sourceUrl: string | null;
            thumbnailUrl: string | null;
            metadata: unknown;
          },
        ): Promise<string | null>;
      }
    ).resolveStoredThumbnail.bind(recoveryService);
    const original = "https://pbs.twimg.com/media/temporary.jpg";

    await expect(
      resolveStoredThumbnail("workspace-1", {
        id: "post-1",
        platform: "twitter",
        sourceUrl: "https://x.com/omega/status/1",
        thumbnailUrl: original,
        metadata: {},
      }),
    ).resolves.toBe(original);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("persists an allowlisted media avatar and updates only its URL", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const cached = `/api/v1/media/thumbnails/${"c".repeat(64)}.png`;
    const persist = jest.fn().mockResolvedValue(cached);
    const recoveryService = new DatasetService(
      { datasetPost: { updateMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      { persist } as never,
    );
    const resolveStoredAvatar = (
      recoveryService as unknown as {
        resolveStoredAvatar(
          workspaceId: string,
          item: { id: string; authorAvatarUrl: string | null },
        ): Promise<string | null>;
      }
    ).resolveStoredAvatar.bind(recoveryService);
    const original = "https://www.google.com/s2/favicons?domain=example.com&sz=128";

    await expect(
      resolveStoredAvatar("workspace-1", { id: "post-1", authorAvatarUrl: original }),
    ).resolves.toBe(cached);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "post-1", workspaceId: "workspace-1", authorAvatarUrl: original },
      data: { authorAvatarUrl: cached },
    });
  });
});
