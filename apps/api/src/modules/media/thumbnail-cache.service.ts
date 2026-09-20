import { Injectable, Logger, Optional } from "@nestjs/common";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PrismaService } from "../../database/prisma.service";

const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024;
const MAX_OEMBED_BYTES = 256 * 1024;
const MAX_SOURCE_PAGE_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;
const FAILURE_CACHE_MS = 10 * 60 * 1_000;
const ALLOWED_HOST_SUFFIXES = [
  "fbcdn.net",
  "cdninstagram.com",
  "tiktokcdn.com",
  "tiktokcdn-us.com",
  "byteoversea.com",
  "ibytedtos.com",
  "twimg.com",
  // Seed/demo media is fetched once and then served from O.M.E.G.A's durable
  // thumbnail store. Redirect targets must remain allowlisted as well.
  "picsum.photos",
  "google.com",
  "gstatic.com",
];

const CONTENT_EXTENSIONS: Record<string, string> = {
  "image/avif": "avif",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const EXTENSION_CONTENT_TYPES = Object.fromEntries(
  Object.entries(CONTENT_EXTENSIONS).map(([contentType, extension]) => [extension, contentType]),
);

interface ThumbnailPayload {
  body: Buffer;
  contentType: string;
}

@Injectable()
export class ThumbnailCacheService {
  private readonly logger = new Logger(ThumbnailCacheService.name);
  private readonly failedUntil = new Map<string, number>();
  private activeTwitterSourceLookups = 0;
  private readonly twitterSourceWaiters: Array<() => void> = [];
  readonly directory = process.env.THUMBNAIL_CACHE_DIR ?? "/app/data/thumbnails";

  constructor(@Optional() private readonly prisma?: PrismaService) {}

  async persist(remoteUrl: string | null | undefined): Promise<string | null> {
    if (!remoteUrl) return null;
    const cachedFilename = this.cachedFilename(remoteUrl);
    if (cachedFilename) return (await this.hasAsset(cachedFilename)) ? remoteUrl : null;
    if (!this.allowedUrl(remoteUrl)) return null;
    if ((this.failedUntil.get(remoteUrl) ?? 0) > Date.now()) return null;

    const hash = createHash("sha256").update(remoteUrl).digest("hex");
    await mkdir(this.directory, { recursive: true });
    const existing = await this.existingFilename(hash);
    if (existing) return this.publicUrl(existing);

    try {
      const response = await this.fetchAllowed(remoteUrl);
      if (!response.ok) throw new Error(`upstream ${response.status}`);
      const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
      const extension = CONTENT_EXTENSIONS[contentType];
      if (!extension) throw new Error(`unsupported content type ${contentType || "unknown"}`);
      const declaredLength = Number(response.headers.get("content-length") ?? 0);
      if (declaredLength > MAX_THUMBNAIL_BYTES) throw new Error("thumbnail is too large");
      const body = await this.readLimitedBody(response);
      if (body.length === 0 || body.length > MAX_THUMBNAIL_BYTES) {
        throw new Error("thumbnail body is empty or too large");
      }
      const filename = `${hash}.${extension}`;
      await this.store(filename, body, contentType, remoteUrl);
      this.failedUntil.delete(remoteUrl);
      return this.publicUrl(filename);
    } catch (error) {
      this.failedUntil.set(remoteUrl, Date.now() + FAILURE_CACHE_MS);
      this.logger.warn(
        `Thumbnail sumber ditolak dan tidak akan diteruskan ke frontend: ${error instanceof Error ? error.message : "unknown error"}`,
      );
      return null;
    }
  }

  async persistForPost(
    platform: string,
    remoteUrl: string | null | undefined,
    sourceUrl: string | null | undefined,
  ): Promise<string | null> {
    if (remoteUrl) {
      const persisted = await this.persist(remoteUrl);
      if (persisted) return persisted;
    }
    return this.resolveFromSource(platform, sourceUrl);
  }

  async resolveForPost(
    platform: string,
    storedUrl: string | null | undefined,
    sourceUrl: string | null | undefined,
    metadataUrl: string | null | undefined,
  ): Promise<string | null> {
    // Fresh provider metadata is authoritative. Try it before the previously
    // cached URL so a repaired/updated post image replaces the old thumbnail.
    const candidates = [...new Set([metadataUrl, storedUrl].filter(Boolean))] as string[];
    for (const candidate of candidates) {
      const persisted = await this.persist(candidate);
      if (persisted) return persisted;
    }
    return this.resolveFromSource(platform, sourceUrl);
  }

  async read(filename: string): Promise<ThumbnailPayload | null> {
    const match = /^([a-f0-9]{64})\.(avif|gif|jpg|png|webp)$/.exec(filename);
    if (!match) return null;
    const [, hash, extension] = match;
    const contentType = EXTENSION_CONTENT_TYPES[extension!];
    if (!contentType) return null;

    const path = join(this.directory, filename);
    try {
      const body = await readFile(path);
      await this.persistDatabaseAsset(hash!, extension!, contentType, body, null);
      return { body, contentType };
    } catch {
      // A recreated container legitimately has an empty filesystem cache.
    }

    if (!this.prisma) return null;
    const asset = await this.prisma.thumbnailAsset
      .findUnique({ where: { hash: hash! } })
      .catch(() => null);
    if (!asset || asset.extension !== extension || asset.mimeType !== contentType) return null;
    const body = Buffer.from(asset.content);
    await mkdir(this.directory, { recursive: true });
    await writeFile(path, body, { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST")
        this.logger.warn(`Gagal memulihkan cache thumbnail: ${error.message}`);
    });
    return { body, contentType };
  }

  private async resolveFromSource(
    platform: string,
    sourceUrl: string | null | undefined,
  ): Promise<string | null> {
    const normalized = platform.toLowerCase();
    if (normalized === "tiktok" && this.allowedSocialSource(sourceUrl, "tiktok.com")) {
      try {
        const endpoint = new URL("https://www.tiktok.com/oembed");
        endpoint.searchParams.set("url", sourceUrl!);
        const response = await fetch(endpoint, {
          redirect: "error",
          signal: AbortSignal.timeout(12_000),
          headers: { Accept: "application/json", "User-Agent": "OMEGA-Thumbnail-Cache/1.0" },
        });
        if (!response.ok) throw new Error(`TikTok oEmbed ${response.status}`);
        const body = await this.readLimitedBody(response, MAX_OEMBED_BYTES);
        const payload = JSON.parse(body.toString("utf8")) as { thumbnail_url?: unknown };
        const resolved = typeof payload.thumbnail_url === "string" ? payload.thumbnail_url : null;
        if (!resolved || !this.allowedUrl(resolved))
          throw new Error("invalid TikTok thumbnail URL");
        return await this.persist(resolved);
      } catch (error) {
        this.logger.warn(
          `Thumbnail TikTok tidak dapat di-resolve: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    }

    const twitterSourceSuffix = this.allowedSocialSource(sourceUrl, "x.com")
      ? "x.com"
      : this.allowedSocialSource(sourceUrl, "twitter.com")
        ? "twitter.com"
        : null;
    if ((normalized === "twitter" || normalized === "x") && twitterSourceSuffix) {
      const sourceCacheKey = `twitter-source:${sourceUrl}`;
      if ((this.failedUntil.get(sourceCacheKey) ?? 0) > Date.now()) return null;
      try {
        const persisted = await this.withTwitterSourceSlot(async () => {
          const page = await this.fetchSocialPage(sourceUrl!, twitterSourceSuffix, "Twitter");
          const body = (await this.readLimitedBody(page, MAX_SOURCE_PAGE_BYTES)).toString("utf8");
          const resolved = this.openGraphImage(body);
          if (!resolved || !this.allowedUrl(resolved)) throw new Error("Twitter og:image missing");
          return this.persist(resolved);
        });
        this.failedUntil.delete(sourceCacheKey);
        return persisted;
      } catch (error) {
        this.failedUntil.set(sourceCacheKey, Date.now() + FAILURE_CACHE_MS);
        this.logger.warn(
          `Thumbnail Twitter tidak dapat di-resolve: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    }

    if (normalized === "instagram" && this.allowedSocialSource(sourceUrl, "instagram.com")) {
      let oembedError: unknown;
      try {
        const endpoint = new URL("https://www.instagram.com/api/v1/oembed/");
        endpoint.searchParams.set("url", sourceUrl!);
        const response = await fetch(endpoint, {
          redirect: "error",
          signal: AbortSignal.timeout(12_000),
          headers: { Accept: "application/json", "User-Agent": "OMEGA-Thumbnail-Cache/1.0" },
        });
        if (!response.ok) throw new Error(`Instagram oEmbed ${response.status}`);
        const body = await this.readLimitedBody(response, MAX_OEMBED_BYTES);
        const payload = JSON.parse(body.toString("utf8")) as { thumbnail_url?: unknown };
        const resolved = typeof payload.thumbnail_url === "string" ? payload.thumbnail_url : null;
        if (!resolved || !this.allowedUrl(resolved)) {
          throw new Error("invalid Instagram thumbnail URL");
        }
        return await this.persist(resolved);
      } catch (error) {
        oembedError = error;
      }

      try {
        const page = await this.fetchSocialPage(sourceUrl!, "instagram.com", "Instagram");
        const body = (await this.readLimitedBody(page, MAX_SOURCE_PAGE_BYTES)).toString("utf8");
        const resolved = this.openGraphImage(body);
        if (!resolved || !this.allowedUrl(resolved)) throw new Error("Instagram og:image missing");
        return await this.persist(resolved);
      } catch (error) {
        this.logger.warn(
          `Thumbnail Instagram tidak dapat di-resolve: oEmbed ${oembedError instanceof Error ? oembedError.message : "unknown error"}; halaman ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    }
    return null;
  }

  private async withTwitterSourceSlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeTwitterSourceLookups >= 3) {
      await new Promise<void>((resolve) => this.twitterSourceWaiters.push(resolve));
    }
    this.activeTwitterSourceLookups += 1;
    try {
      return await task();
    } finally {
      this.activeTwitterSourceLookups -= 1;
      this.twitterSourceWaiters.shift()?.();
    }
  }

  private allowedHost(hostname: string): boolean {
    const normalized = hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some(
      (suffix) => normalized === suffix || normalized.endsWith(`.${suffix}`),
    );
  }

  private allowedUrl(rawUrl: string): boolean {
    try {
      const url = new URL(rawUrl);
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        (!url.port || url.port === "443") &&
        this.allowedHost(url.hostname)
      );
    } catch {
      return false;
    }
  }

  private allowedSocialSource(rawUrl: string | null | undefined, suffix: string): boolean {
    if (!rawUrl) return false;
    try {
      const url = new URL(rawUrl);
      const hostname = url.hostname.toLowerCase();
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        (!url.port || url.port === "443") &&
        (hostname === suffix || hostname.endsWith(`.${suffix}`))
      );
    } catch {
      return false;
    }
  }

  private cachedFilename(rawUrl: string | null | undefined): string | null {
    if (!rawUrl) return null;
    const prefix = "/api/v1/media/thumbnails/";
    if (!rawUrl.startsWith(prefix)) return null;
    const filename = rawUrl.slice(prefix.length);
    return /^[a-f0-9]{64}\.(avif|gif|jpg|png|webp)$/.test(filename) ? filename : null;
  }

  private publicUrl(filename: string): string {
    return `/api/v1/media/thumbnails/${filename}`;
  }

  private async hasAsset(filename: string): Promise<boolean> {
    if (await this.exists(join(this.directory, filename))) return true;
    if (!this.prisma) return false;
    const hash = filename.slice(0, 64);
    const extension = filename.slice(65);
    const asset = await this.prisma.thumbnailAsset
      .findUnique({ where: { hash }, select: { extension: true } })
      .catch(() => null);
    return asset?.extension === extension;
  }

  private async existingFilename(hash: string): Promise<string | null> {
    for (const extension of Object.values(CONTENT_EXTENSIONS)) {
      const filename = `${hash}.${extension}`;
      if (!(await this.exists(join(this.directory, filename)))) continue;
      const body = await readFile(join(this.directory, filename));
      await this.persistDatabaseAsset(
        hash,
        extension,
        EXTENSION_CONTENT_TYPES[extension]!,
        body,
        null,
      );
      return filename;
    }
    if (!this.prisma) return null;
    const asset = await this.prisma.thumbnailAsset
      .findUnique({ where: { hash }, select: { extension: true } })
      .catch(() => null);
    return asset && EXTENSION_CONTENT_TYPES[asset.extension] ? `${hash}.${asset.extension}` : null;
  }

  private async store(
    filename: string,
    body: Buffer,
    contentType: string,
    sourceUrl: string,
  ): Promise<void> {
    await writeFile(join(this.directory, filename), body, { flag: "wx" }).catch(
      async (error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      },
    );
    const hash = filename.slice(0, 64);
    const extension = filename.slice(65);
    await this.persistDatabaseAsset(hash, extension, contentType, body, sourceUrl);
  }

  private async persistDatabaseAsset(
    hash: string,
    extension: string,
    mimeType: string,
    body: Buffer,
    sourceUrl: string | null,
  ): Promise<void> {
    if (!this.prisma) return;
    await this.prisma.thumbnailAsset
      .upsert({
        where: { hash },
        create: {
          hash,
          extension,
          mimeType,
          sizeBytes: body.length,
          content: Uint8Array.from(body),
          sourceUrl,
        },
        update: {},
      })
      .catch((error: unknown) => {
        // Concurrent hydration requests may race after the filesystem write.
        // Another request has already persisted the same content-addressed
        // hash, which is a successful outcome rather than a cache failure.
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "P2002"
        ) {
          return;
        }
        this.logger.warn(
          `Thumbnail tersimpan di cache lokal tetapi gagal dipersistenkan: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      });
  }

  private async fetchAllowed(rawUrl: string): Promise<Response> {
    let current = rawUrl;
    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
      if (!this.allowedUrl(current)) throw new Error("thumbnail URL is not allowed");
      const hostname = new URL(current).hostname.toLowerCase();
      const response = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
        headers: {
          Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
          "User-Agent": "Mozilla/5.0 (compatible; OMEGA-Thumbnail-Cache/1.0)",
          ...(hostname.endsWith("fbcdn.net") || hostname.endsWith("cdninstagram.com")
            ? { Referer: "https://www.instagram.com/" }
            : {}),
        },
      });
      if (response.status < 300 || response.status >= 400) return response;
      const location = response.headers.get("location");
      if (!location) throw new Error("thumbnail redirect is invalid");
      current = new URL(location, current).toString();
    }
    throw new Error(`thumbnail exceeded ${MAX_REDIRECTS} redirects`);
  }

  private async fetchSocialPage(
    rawUrl: string,
    allowedSuffix: string,
    sourceLabel: string,
  ): Promise<Response> {
    let current = rawUrl;
    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
      if (!this.allowedSocialSource(current, allowedSuffix)) {
        throw new Error(`${sourceLabel} source URL is not allowed`);
      }
      const response = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128 Safari/537.36",
        },
      });
      if (response.status >= 200 && response.status < 300) return response;
      if (response.status < 300 || response.status >= 400) {
        throw new Error(`${sourceLabel} source ${response.status}`);
      }
      const location = response.headers.get("location");
      if (!location) throw new Error(`${sourceLabel} redirect is invalid`);
      current = new URL(location, current).toString();
    }
    throw new Error(`${sourceLabel} source exceeded ${MAX_REDIRECTS} redirects`);
  }

  private openGraphImage(html: string): string | null {
    for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
      const property = tag.match(/(?:property|name)=["']([^"']+)["']/i)?.[1]?.toLowerCase();
      if (property !== "og:image" && property !== "twitter:image") continue;
      const content = tag.match(/content=["']([^"']+)["']/i)?.[1];
      if (content) return content.replace(/&amp;/g, "&").trim();
    }
    return null;
  }

  private async readLimitedBody(
    response: Response,
    maximumBytes = MAX_THUMBNAIL_BYTES,
  ): Promise<Buffer> {
    if (!response.body) return Buffer.alloc(0);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maximumBytes) {
          await reader.cancel();
          throw new Error("thumbnail response is too large");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, total);
  }

  private async exists(path: string): Promise<boolean> {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  }
}
