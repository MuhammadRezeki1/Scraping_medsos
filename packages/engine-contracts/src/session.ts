import type { SourcePlatform } from "./platform";

export const ENGINE_SESSION_SLOT_LIMIT = 10;

export type EngineSessionKind =
  "cookies" | "session-json" | "account-db" | "not-required" | "unsupported";

export type EngineSessionState =
  | "ready"
  | "degraded"
  | "configured"
  | "missing"
  | "invalid"
  | "unavailable"
  | "not-required"
  | "unsupported";

export type EngineSessionVerificationState = "verified" | "failed" | "unchecked";

export interface EngineSessionEntry {
  id: string;
  username: string;
  /** @deprecated Use username. Kept only for older engine responses. */
  label?: string;
  status: "ready" | "invalid" | "cooldown";
  active: boolean;
  default?: boolean;
  updatedAt?: string | null;
  lastUsedAt?: string | null;
  cooldownUntil?: string | null;
  failureCount?: number;
  verificationStatus?: EngineSessionVerificationState;
  verifiedAt?: string | null;
  verificationMessage?: string | null;
  /** Search capability is tracked separately because comments can remain usable. */
  searchStatus?: "ready" | "invalid" | "cooldown";
  searchCooldownUntil?: string | null;
  searchFailureCount?: number;
  searchVerificationMessage?: string | null;
}

export interface EngineSessionStatus {
  platform: SourcePlatform;
  supported: boolean;
  required: boolean;
  kind: EngineSessionKind;
  configured: boolean;
  status: EngineSessionState;
  message: string;
  updatedAt?: string | null;
  activeSessionId?: string | null;
  sessions?: EngineSessionEntry[];
  healthySessionCount?: number;
  searchHealthySessionCount?: number;
  totalSessionCount?: number;
  slotLimit?: number;
  details?: Record<string, unknown>;
}

export interface EngineSessionUpdateRequest {
  kind?: EngineSessionKind;
  payload: unknown;
}

export interface EngineSessionClearRequest {
  sessionId?: string;
}
