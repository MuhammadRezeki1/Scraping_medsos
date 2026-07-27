export type BrowserSessionStatus = "active" | "available" | "leased" | "offline";

export interface BrowserSession {
  id: string;
  browserId: string | null;
  name: string;
  status: BrowserSessionStatus;
  targetDomain: string;
  owner: string;
}

export interface BrowserRegistryItem {
  id: string;
  code: string;
  name: string;
  status: string;
}

export interface BrowserOverview {
  total: number;
  active: number;
  available: number;
  browsers: BrowserRegistryItem[];
  sessions: BrowserSession[];
}

export interface CreateBrowserSessionInput {
  browserId: string;
  investigationId: string;
  targetDomain?: string;
}
