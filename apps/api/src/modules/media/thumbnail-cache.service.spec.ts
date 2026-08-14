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

  it("rejects arbitrary hosts before making a request", async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    const service = new ThumbnailCacheService();

    await expect(service.persist("https://example.com/private.jpg")).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
