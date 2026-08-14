import { Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024;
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
    let parsed: URL;
    try {
      parsed = new URL(remoteUrl);
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:" || !this.allowedHost(parsed.hostname)) return null;

    const hash = createHash("sha256").update(remoteUrl).digest("hex");
    await mkdir(this.directory, { recursive: true });
    for (const extension of Object.values(CONTENT_EXTENSIONS)) {
      const existing = join(this.directory, `${hash}.${extension}`);
      if (await this.exists(existing)) return `/api/v1/media/thumbnails/${hash}.${extension}`;
    }

    try {
      const response = await fetch(remoteUrl, {
        signal: AbortSignal.timeout(12_000),
        headers: { "User-Agent": "OMEGA-Thumbnail-Cache/1.0" },
      });
      if (!response.ok) throw new Error(`upstream ${response.status}`);
      const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
      const extension = CONTENT_EXTENSIONS[contentType];
      if (!extension) throw new Error(`unsupported content type ${contentType || "unknown"}`);
      const declaredLength = Number(response.headers.get("content-length") ?? 0);
      if (declaredLength > MAX_THUMBNAIL_BYTES) throw new Error("thumbnail is too large");
      const body = Buffer.from(await response.arrayBuffer());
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

  private allowedHost(hostname: string): boolean {
    const normalized = hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some(
      (suffix) => normalized === suffix || normalized.endsWith(`.${suffix}`),
    );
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
