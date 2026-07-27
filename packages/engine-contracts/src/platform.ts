export const SOURCE_PLATFORMS = [
  "twitter",
  "instagram",
  "tiktok",
  "facebook",
  "linkedin",
  "youtube",
  "news",
] as const;

export type SourcePlatform = (typeof SOURCE_PLATFORMS)[number];

export function isSourcePlatform(value: string): value is SourcePlatform {
  return SOURCE_PLATFORMS.some((platform) => platform === value);
}
