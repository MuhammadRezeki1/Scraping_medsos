function positiveInteger(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function databaseUrlWithPoolSettings(
  databaseUrl: string | undefined,
  connectionLimit = process.env.DATABASE_POOL_CONNECTION_LIMIT,
  poolTimeoutSeconds = process.env.DATABASE_POOL_TIMEOUT_SECONDS,
): string | undefined {
  if (!databaseUrl) return databaseUrl;
  const limit = positiveInteger(connectionLimit);
  const timeout = positiveInteger(poolTimeoutSeconds);
  if (limit === null && timeout === null) return databaseUrl;

  try {
    const url = new URL(databaseUrl);
    if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") return databaseUrl;
    if (limit !== null) url.searchParams.set("connection_limit", String(limit));
    if (timeout !== null) url.searchParams.set("pool_timeout", String(timeout));
    return url.toString();
  } catch {
    // Preserve Prisma's own actionable validation error for malformed URLs.
    return databaseUrl;
  }
}
