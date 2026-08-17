import { Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024;
const MAX_OEMBED_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;
const ALLOWED_HOST_SUFFIXES = [
  "fbcdn.net",
  "cdninstagram.com",
  "tiktokcdn.com",
  "tiktokcdn-us.com",
  "byteoversea.com",
  "ibytedtos.com",
  "twimg.com",
];

const CONTENT_EXTENSIONS: Record<string, string> = {
  "image/avif": "avif",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

@Injectable()
export class ThumbnailCacheService {
  private readonly logger = new Logger(ThumbnailCacheService.name);
  readonly directory = process.env.THUMBNAIL_CACHE_DIR ?? "/app/data/thumbnails";

  async persist(remoteUrl: string | null | undefined): Promise<string | null> {
    if (!remoteUrl || remoteUrl.startsWith("/api/v1/media/thumbnails/")) {
      return remoteUrl ?? null;
    }
    if (!this.allowedUrl(remoteUrl)) return null;

    const hash = createHash("sha256").update(remoteUrl).digest("hex");
    await mkdir(this.directory, { recursive: true });
    for (const extension of Object.values(CONTENT_EXTENSIONS)) {
      const existing = join(this.directory, `${hash}.${extension}`);
      if (await this.exists(existing)) return `/api/v1/media/thumbnails/${hash}.${extension}`;
    }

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
      await writeFile(join(this.directory, filename), body, { flag: "wx" }).catch(async (error) => {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      });
      return `/api/v1/media/thumbnails/${filename}`;
    } catch (error) {
      this.logger.warn(
        `Thumbnail tetap memakai URL sumber karena cache gagal: ${error instanceof Error ? error.message : "unknown error"}`,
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
      const cachedFilename = this.cachedFilename(remoteUrl);
      if (cachedFilename) {
        return (await this.exists(join(this.directory, cachedFilename))) ? remoteUrl : null;
      }
      if (!this.allowedUrl(remoteUrl)) return null;
      return (await this.persist(remoteUrl)) ?? remoteUrl;
    }
    if (platform.toLowerCase() !== "tiktok" || !this.allowedTikTokSource(sourceUrl)) return null;

    try {
      const endpoint = new URL("https://www.tiktok.com/oembed");
      endpoint.searchParams.set("url", sourceUrl!);
      const response = await fetch(endpoint, {
        redirect: "error",
        signal: AbortSignal.timeout(12_000),
        headers: {
          Accept: "application/json",
          "User-Agent": "OMEGA-Thumbnail-Cache/1.0",
        },
      });
      if (!response.ok) throw new Error(`TikTok oEmbed ${response.status}`);
      const body = await this.readLimitedBody(response, MAX_OEMBED_BYTES);
      const payload = JSON.parse(body.toString("utf8")) as { thumbnail_url?: unknown };
      const resolved = typeof payload.thumbnail_url === "string" ? payload.thumbnail_url : null;
      if (!resolved || !this.allowedUrl(resolved)) throw new Error("invalid TikTok thumbnail URL");
      return (await this.persist(resolved)) ?? resolved;
    } catch (error) {
      this.logger.warn(
        `Thumbnail TikTok tidak dapat di-resolve: ${error instanceof Error ? error.message : "unknown error"}`,
      );
      return null;
    }
  }

  async resolveForPost(
    platform: string,
    storedUrl: string | null | undefined,
    sourceUrl: string | null | undefined,
    metadataUrl: string | null | undefined,
  ): Promise<string | null> {
    const cachedFilename = this.cachedFilename(storedUrl);
    if (cachedFilename) {
      if (await this.exists(join(this.directory, cachedFilename))) return storedUrl!;
      return this.persistForPost(platform, metadataUrl, sourceUrl);
    }
    if (storedUrl) return storedUrl;
    return this.persistForPost(platform, metadataUrl, sourceUrl);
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

  private allowedTikTokSource(rawUrl: string | null | undefined): boolean {
    if (!rawUrl) return false;
    try {
      const url = new URL(rawUrl);
      const hostname = url.hostname.toLowerCase();
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        (!url.port || url.port === "443") &&
        (hostname === "tiktok.com" || hostname.endsWith(".tiktok.com"))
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

  private async fetchAllowed(rawUrl: string): Promise<Response> {
    let current = rawUrl;
    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
      if (!this.allowedUrl(current)) throw new Error("thumbnail URL is not allowed");
      const response = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
        headers: { "User-Agent": "OMEGA-Thumbnail-Cache/1.0" },
      });
      if (response.status < 300 || response.status >= 400) return response;
      const location = response.headers.get("location");
      if (!location) throw new Error("thumbnail redirect is invalid");
      current = new URL(location, current).toString();
    }
    throw new Error(`thumbnail exceeded ${MAX_REDIRECTS} redirects`);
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
          throw new Error("thumbnail is too large");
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
