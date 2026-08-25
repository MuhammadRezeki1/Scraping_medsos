export interface SettingsOverview {
  organizationName: string;
  plan: string;
  userCount: number;
  apiIntegrations: number;
  auditEnabled: boolean;
}

export interface UserListItem {
  id: string;
  name: string;
  email: string;
  active: boolean;
  role: { id: string; name: string };
}

export interface CreateUserInput {
  name: string;
  email: string;
  password: string;
  role: "Administrator" | "Analyst";
}

export interface AiRouteProfile {
  id: string;
  name: string;
  baseUrl: string;
  combo: string;
  availableCombos: string[];
  comboHealth: Array<{
    combo: string;
    status: "unknown" | "healthy" | "failed";
    checkedAt: string | null;
    latencyMs: number | null;
    message: string | null;
  }>;
  enabled: boolean;
  priority: number;
  managedBy: "environment" | "database";
  deletable: boolean;
  apiKeyConfigured: boolean;
  maskedApiKey: string;
  createdAt: string;
  updatedAt: string;
  lastTestAt: string | null;
  lastTestStatus: "healthy" | "failed" | null;
  lastTestMessage: string | null;
  lastDiscoveryAt: string | null;
  quotaStatus: "unknown" | "available" | "rate_limited" | "exhausted" | "auth_failed";
  quotaMessage: string | null;
  quotaCheckedAt: string | null;
  retryAfter: string | null;
}

export interface AiRouteInput {
  name: string;
  baseUrl: string;
  combo?: string;
  apiKey?: string;
  enabled?: boolean;
  priority?: number;
}
