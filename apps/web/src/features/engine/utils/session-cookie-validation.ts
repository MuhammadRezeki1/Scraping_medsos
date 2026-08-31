import type { SourcePlatform } from "@sios/engine-contracts";

type CookieRecord = Record<string, unknown>;

const COOKIE_REQUIREMENTS: Partial<
  Record<SourcePlatform, { names: string[]; domains: string[]; label: string }>
> = {
  instagram: {
    names: ["sessionid", "ds_user_id", "csrftoken"],
    domains: ["instagram.com"],
    label: "Instagram",
  },
  tiktok: {
    names: ["sessionid", "sessionid_ss", "ttwid"],
    domains: ["tiktok.com"],
    label: "TikTok",
  },
  twitter: {
    names: ["auth_token", "ct0"],
    domains: ["x.com", "twitter.com"],
    label: "X/Twitter",
  },
};

function isRecord(value: unknown): value is CookieRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cookieArray(payload: unknown): CookieRecord[] {
  const cookies = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.cookies)
      ? payload.cookies
      : [];
  return cookies.filter(isRecord);
}

function isExpired(cookie: CookieRecord): boolean {
  const rawExpiry = cookie.expirationDate ?? cookie.expires;
  if (rawExpiry === undefined || rawExpiry === null || rawExpiry === "") return false;
  const expiry = Number(rawExpiry);
  if (!Number.isFinite(expiry) || expiry <= 0) return false;
  const normalizedExpiry = expiry > 10_000_000_000 ? expiry / 1_000 : expiry;
  return normalizedExpiry <= Date.now() / 1_000;
}

export function validatePlatformCookies(platform: SourcePlatform, payload: unknown): void {
  const requirement = COOKIE_REQUIREMENTS[platform];
  if (!requirement) return;

  const cookies = cookieArray(payload);
  if (cookies.length === 0) {
    throw new Error("Cookie JSON harus berupa array hasil export Cookie-Editor.");
  }

  const matchingCookies = cookies.filter((cookie) => {
    const name = typeof cookie.name === "string" ? cookie.name.trim() : "";
    const value = typeof cookie.value === "string" ? cookie.value.trim() : cookie.value;
    if (!name || value === undefined || value === null || value === "") return false;
    const domain =
      typeof cookie.domain === "string" ? cookie.domain.toLowerCase().replace(/^\./, "") : "";
    return (
      !domain ||
      requirement.domains.some((allowed) => domain === allowed || domain.endsWith(`.${allowed}`))
    );
  });
  const byName = new Map(
    matchingCookies.map((cookie) => [String(cookie.name).trim(), cookie] as const),
  );
  const missing = requirement.names.filter((name) => !byName.has(name));
  if (missing.length > 0) {
    throw new Error(
      `Cookie ${requirement.label} belum lengkap. Wajib: ${requirement.names.join(", ")}. Tidak ditemukan: ${missing.join(", ")}.`,
    );
  }

  const expired = requirement.names.filter((name) => {
    const cookie = byName.get(name);
    return cookie ? isExpired(cookie) : false;
  });
  if (expired.length > 0) {
    throw new Error(
      `Cookie ${requirement.label} sudah kedaluwarsa (${expired.join(", ")}). Login ulang lalu export cookie baru.`,
    );
  }
}

export function requiredPlatformCookies(platform: SourcePlatform): string[] {
  return COOKIE_REQUIREMENTS[platform]?.names ?? [];
}
