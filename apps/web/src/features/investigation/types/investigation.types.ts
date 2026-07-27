export type InvestigationStatus =
  "draft" | "ready" | "running" | "paused" | "completed" | "failed" | "cancelled";

export interface InvestigationItem {
  id: string;
  title: string;
  status: InvestigationStatus;
  platform: string;
  target: string;
  updatedAt: string;
}

export interface InvestigationOverview {
  total: number;
  active: number;
  completed: number;
  evidenceCount: number;
  items: InvestigationItem[];
}

export interface CreateInvestigationInput {
  title: string;
  description?: string;
  platform: "twitter" | "instagram" | "tiktok" | "facebook" | "linkedin" | "youtube" | "news";
  target: string;
}
