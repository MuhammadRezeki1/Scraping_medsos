export interface DatasetPostIdentity {
  platform: string;
  externalId: string;
  sourceUrl: string | null;
  normalizedUrl?: string | null;
  duplicateOfId?: string | null;
}

export interface DeduplicableDatasetPost extends DatasetPostIdentity {
  updatedAt: Date;
  likeCount: bigint;
  commentCount: bigint;
  viewCount: bigint;
  shareCount: bigint;
}

export function latestUniqueDatasetPosts<T extends DeduplicableDatasetPost>(posts: T[]): T[] {
  const latest = new Map<string, T>();
  for (const post of posts) {
    const key = canonicalDatasetPostKey(post);
    const current = latest.get(key);
    if (!current || isNewer(post, current)) latest.set(key, post);
  }
  return [...latest.values()];
}

export function canonicalDatasetPostKey(post: DatasetPostIdentity): string {
  const platform = post.platform.toLocaleLowerCase("id-ID");
  const url = post.normalizedUrl || post.sourceUrl;
  if (url) return `${platform}|${canonicalUrl(url)}`;
  if (post.duplicateOfId) return `${platform}|duplicate:${post.duplicateOfId}`;
  return `${platform}|external:${post.externalId.toLocaleLowerCase("id-ID")}`;
}

function canonicalUrl(value: string): string {
  try {
    const url = new URL(value);
    let host = url.hostname.toLocaleLowerCase("id-ID").replace(/^www\./, "");
    if (host === "twitter.com" || host === "mobile.twitter.com") host = "x.com";
    let path = url.pathname.replace(/\/+$/, "").toLocaleLowerCase("id-ID");
    path = path.match(/\/(?:p|reel|reels|video|status)\/[^/]+/i)?.[0] ?? path;
    path = path.replace(/^\/reels\//, "/reel/");
    return `${host}${path}`;
  } catch {
    return value
      .replace(/[?#].*$/, "")
      .replace(/\/+$/, "")
      .toLocaleLowerCase("id-ID");
  }
}

function isNewer<T extends DeduplicableDatasetPost>(candidate: T, current: T): boolean {
  const candidateTime = candidate.updatedAt.getTime();
  const currentTime = current.updatedAt.getTime();
  if (candidateTime !== currentTime) return candidateTime > currentTime;
  return engagement(candidate) > engagement(current);
}

function engagement(post: DeduplicableDatasetPost): bigint {
  return post.likeCount + post.commentCount + post.viewCount + post.shareCount;
}
