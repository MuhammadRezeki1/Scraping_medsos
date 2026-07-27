import type { SourcePlatform } from "./platform";

export interface SourceReference {
  platform: SourcePlatform;
  externalId: string;
  url?: string;
}

export interface Metrics {
  likes?: number;
  comments?: number;
  shares?: number;
  views?: number;
  reposts?: number;
  followers?: number;
}

export interface Language {
  code: string;
  confidence?: number;
}

export interface Sentiment {
  label: "positive" | "neutral" | "negative" | "unknown";
  score?: number;
  model?: string;
}

export interface Mention {
  username: string;
  externalUserId?: string;
}

export interface Hashtag {
  value: string;
}

export interface Media {
  id?: string;
  type: "image" | "video" | "audio" | "document" | "unknown";
  url: string;
  thumbnailUrl?: string;
  mimeType?: string;
}

export interface SocialUser {
  id: string;
  source: SourceReference;
  username?: string;
  displayName?: string;
  biography?: string;
  avatarUrl?: string;
  verified?: boolean;
  metrics?: Metrics;
}

export interface SocialComment {
  id: string;
  source: SourceReference;
  postId: string;
  parentCommentId?: string;
  author?: SocialUser;
  text: string;
  publishedAt?: string;
  metrics?: Metrics;
  language?: Language;
  sentiment?: Sentiment;
}

export interface SocialPost {
  id: string;
  source: SourceReference;
  author?: SocialUser;
  title?: string;
  text?: string;
  publishedAt?: string;
  collectedAt: string;
  media: Media[];
  mentions: Mention[];
  hashtags: Hashtag[];
  metrics?: Metrics;
  language?: Language;
  sentiment?: Sentiment;
  comments?: SocialComment[];
  raw?: Record<string, unknown>;
}
