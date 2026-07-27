export interface AlertItem {
  id: string;
  source: string;
  title: string;
  message: string;
  severity: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  status: "ACTIVE" | "ACKNOWLEDGED" | "ESCALATED" | "RESOLVED" | "CLOSED";
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AlertRule {
  id: string;
  name: string;
  source: string;
  metric: string;
  operator: string;
  threshold: number | null;
  severity: AlertItem["severity"];
  enabled: boolean;
  workspaceId: string | null;
}

export interface CreateAlertRuleInput {
  name: string;
  source: string;
  metric: string;
  operator: string;
  threshold?: number;
  severity: AlertItem["severity"];
}
