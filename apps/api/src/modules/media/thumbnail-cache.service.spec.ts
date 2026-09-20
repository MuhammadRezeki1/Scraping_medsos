import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThumbnailCacheService } from "./thumbnail-cache.service";

describe("ThumbnailCacheService", () => {
  const originalDirectory = process.env.THUMBNAIL_CACHE_DIR;
  const originalFetch = global.fetch;
  let directory = "";

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "omega-thumbnail-test-"));
    process.env.THUMBNAIL_CACHE_DIR = directory;
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    if (originalDirectory === undefined) delete process.env.THUMBNAIL_CACHE_DIR;
    else process.env.THUMBNAIL_CACHE_DIR = originalDirectory;
    await rm(directory, { recursive: true, force: true });
  });

  it("stores an allowed social thumbnail and reuses the immutable file", async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(Buffer.from("image-body"), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    const url = "https://pbs.twimg.com/media/example.jpg";
    const stored = await service.persist(url);
    const reused = await service.persist(url);

    expect(stored).toMatch(/^\/api\/v1\/media\/thumbnails\/[a-f0-9]{64}\.jpg$/);
    expect(reused).toBe(stored);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await readFile(join(directory, stored!.split("/").at(-1)!), "utf8")).toBe("image-body");
  });

  it("stores an allowlisted seed thumbnail after its CDN redirect", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://fastly.picsum.photos/id/42/800/600.jpg" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(Buffer.from("seed-image"), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
      );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    const stored = await service.persist("https://picsum.photos/seed/omega/800/600");

    expect(stored).toMatch(/^\/api\/v1\/media\/thumbnails\/[a-f0-9]{64}\.jpg$/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects arbitrary hosts before making a request", async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    await expect(service.persist("https://example.com/private.jpg")).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects redirects from an allowed CDN to an internal host", async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1:3100/private" },
      }),
    );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    await expect(service.persist("https://pbs.twimg.com/media/example.jpg")).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://pbs.twimg.com/media/example.jpg",
      expect.objectContaining({ redirect: "manual" }),
    );
  });

  it("resolves, stores, and returns a missing TikTok post thumbnail", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        Response.json({ thumbnail_url: "https://p16-sign.tiktokcdn.com/example.webp" }),
      )
      .mockResolvedValueOnce(
        new Response(Buffer.from("tiktok-image"), {
          status: 200,
          headers: { "content-type": "image/webp" },
        }),
      );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    const stored = await service.persistForPost(
      "tiktok",
      null,
      "https://www.tiktok.com/@omega/video/123456789",
    );

    expect(stored).toMatch(/^\/api\/v1\/media\/thumbnails\/[a-f0-9]{64}\.webp$/);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        origin: "https://www.tiktok.com",
        pathname: "/oembed",
      }),
      expect.objectContaining({ redirect: "error" }),
    );
  });

  it("does not resolve TikTok thumbnails for an untrusted source URL", async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    await expect(
      service.persistForPost("tiktok", null, "https://example.com/@omega/video/123"),
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("repairs a stale local Instagram thumbnail from stored metadata", async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(Buffer.from("instagram-image"), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    const resolved = await service.resolveForPost(
      "instagram",
      `/api/v1/media/thumbnails/${"a".repeat(64)}.jpg`,
      "https://www.instagram.com/p/example/",
      "https://scontent.cdninstagram.com/example.jpg",
    );

    expect(resolved).toMatch(/^\/api\/v1\/media\/thumbnails\/[a-f0-9]{64}\.jpg$/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("prefers a newly supplied metadata image over the existing cached thumbnail", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(Buffer.from("old-image"), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(Buffer.from("new-image"), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
      );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();
    const oldThumbnail = await service.persist("https://scontent.cdninstagram.com/old.jpg");

    const resolved = await service.resolveForPost(
      "instagram",
      oldThumbnail,
      "https://www.instagram.com/p/example/",
      "https://scontent.cdninstagram.com/new.jpg",
    );

    expect(resolved).not.toBe(oldThumbnail);
    expect(await readFile(join(directory, resolved!.split("/").at(-1)!), "utf8")).toBe("new-image");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("recovers and stores an expired Instagram thumbnail through oEmbed", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        Response.json({ thumbnail_url: "https://scontent.cdninstagram.com/fresh.jpg" }),
      )
      .mockResolvedValueOnce(
        new Response(Buffer.from("fresh-instagram-image"), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
      );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    const resolved = await service.persistForPost(
      "instagram",
      null,
      "https://www.instagram.com/p/example/",
    );

    expect(resolved).toMatch(/^\/api\/v1\/media\/thumbnails\/[a-f0-9]{64}\.jpg$/);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        origin: "https://www.instagram.com",
        pathname: "/api/v1/oembed/",
      }),
      expect.objectContaining({ redirect: "error" }),
    );
  });

  it("recovers a missing Twitter thumbnail from stored metadata", async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(Buffer.from("twitter-image"), {
        status: 200,
        headers: { "content-type": "image/webp" },
      }),
    );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    const resolved = await service.resolveForPost(
      "twitter",
      null,
      "https://x.com/omega/status/1",
      "https://pbs.twimg.com/media/example.webp",
    );

    expect(resolved).toMatch(/^\/api\/v1\/media\/thumbnails\/[a-f0-9]{64}\.webp$/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("recovers a missing Twitter card thumbnail from the public status page", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(
          '<html><head><meta property="og:image" content="https://pbs.twimg.com/card_img/article.jpg?format=jpg&amp;name=orig"></head></html>',
          { status: 200, headers: { "content-type": "text/html" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(Buffer.from("twitter-card-image"), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
      );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    const resolved = await service.resolveForPost(
      "twitter",
      null,
      "https://x.com/GoRiauCom/status/2091911600043446374",
      null,
    );

    expect(resolved).toMatch(/^\/api\/v1\/media\/thumbnails\/[a-f0-9]{64}\.jpg$/);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://x.com/GoRiauCom/status/2091911600043446374",
      expect.objectContaining({ redirect: "manual" }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://pbs.twimg.com/card_img/article.jpg?format=jpg&name=orig",
      expect.objectContaining({ redirect: "manual" }),
    );
  });

  it("bounds concurrent Twitter status-page lookups", async () => {
    let activeStatusPages = 0;
    let maximumStatusPages = 0;
    global.fetch = jest.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://x.com/")) {
        activeStatusPages += 1;
        maximumStatusPages = Math.max(maximumStatusPages, activeStatusPages);
        await new Promise((resolve) => setTimeout(resolve, 10));
        activeStatusPages -= 1;
        const id = url.split("/").at(-1);
        return new Response(
          `<meta property="og:image" content="https://pbs.twimg.com/card_img/${id}.jpg">`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      return new Response(Buffer.from("twitter-card-image"), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }) as typeof fetch;
    const service = new ThumbnailCacheService();

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        service.resolveForPost("twitter", null, `https://x.com/omega/status/${index + 1}`, null),
      ),
    );

    expect(results.every(Boolean)).toBe(true);
    expect(maximumStatusPages).toBe(3);
  });

  it("keeps a text-only Twitter post without an artificial thumbnail", async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response("<html><head></head><body>Text-only tweet</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    await expect(
      service.resolveForPost("twitter", null, "https://x.com/omega/status/2", null),
    ).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not forward an expired but syntactically valid remote URL", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(
        new Response("expired", { status: 403, headers: { "content-type": "text/plain" } }),
      );
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    await expect(
      service.resolveForPost(
        "twitter",
        "https://pbs.twimg.com/media/expired.jpg",
        "https://x.com/omega/status/3",
        null,
      ),
    ).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://pbs.twimg.com/media/expired.jpg",
      expect.objectContaining({ redirect: "manual" }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://x.com/omega/status/3",
      expect.objectContaining({ redirect: "manual" }),
    );
  });

  it("restores a thumbnail from durable database bytes after the filesystem cache is gone", async () => {
    let stored: Record<string, unknown> | null = null;
    const prisma = {
      thumbnailAsset: {
        findUnique: jest.fn(async () => stored),
        upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => {
          stored = create;
          return create;
        }),
      },
    };
    global.fetch = jest.fn().mockResolvedValue(
      new Response(Buffer.from("durable-image"), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    );
    const service = new ThumbnailCacheService(prisma as never);
    const publicUrl = await service.persist("https://pbs.twimg.com/media/durable.jpg");
    const filename = publicUrl!.split("/").at(-1)!;
    await rm(directory, { recursive: true, force: true });

    const recovered = await service.read(filename);

    expect(recovered?.body.toString("utf8")).toBe("durable-image");
    expect(recovered?.contentType).toBe("image/jpeg");
    expect(prisma.thumbnailAsset.upsert).toHaveBeenCalledTimes(1);
  });
});
