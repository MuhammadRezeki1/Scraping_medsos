import type { EngineSessionEntry, EngineSessionStatus } from "@sios/engine-contracts";

type SessionFingerprint = Pick<EngineSessionEntry, "id" | "updatedAt" | "verifiedAt">;

function sessionWasUpdated(previous: SessionFingerprint, current: SessionFingerprint): boolean {
  return previous.updatedAt !== current.updatedAt || previous.verifiedAt !== current.verifiedAt;
}

function lastSessionId(sessions: readonly SessionFingerprint[]): string | null {
  return sessions.at(-1)?.id ?? null;
}

/**
 * Resolves the slot created or refreshed by a successful save response.
 *
 * `activeSessionId` cannot be used as the primary signal: multi-account engines
 * such as Twitter can keep every account active while that field continues to
 * point at the first account. Engine pools append a saved slot to their response,
 * so a new ID is authoritative and a changed timestamp identifies a refreshed ID.
 */
export function resolveSavedSessionId(
  previousSessions: readonly SessionFingerprint[],
  status: Pick<EngineSessionStatus, "activeSessionId" | "sessions">,
): string | null {
  const currentSessions = status.sessions ?? [];
  if (currentSessions.length === 0) return status.activeSessionId ?? null;

  const previousById = new Map(previousSessions.map((entry) => [entry.id, entry]));
  const newSessions = currentSessions.filter((entry) => !previousById.has(entry.id));
  if (newSessions.length > 0) return lastSessionId(newSessions);

  const refreshedSessions = currentSessions.filter((entry) => {
    const previous = previousById.get(entry.id);
    return previous ? sessionWasUpdated(previous, entry) : false;
  });
  if (refreshedSessions.length > 0) return lastSessionId(refreshedSessions);

  // All current engines place a newly saved/refreshed entry at the end of the
  // pool. This fallback is safer than selecting an unrelated first active slot.
  return lastSessionId(currentSessions) ?? status.activeSessionId ?? null;
}
