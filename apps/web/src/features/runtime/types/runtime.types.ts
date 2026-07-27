export type RuntimeNodeStatus = "online" | "busy" | "idle" | "offline" | "failed";

export interface RuntimeNode {
  id: string;
  name: string;
  status: RuntimeNodeStatus;
  cpuPercent: number;
  memoryPercent: number;
  activeJobs: number;
}

export interface RuntimeOverview {
  total: number;
  running: number;
  failed: number;
  nodes: RuntimeNode[];
}

export interface CreateRuntimeInput {
  code: string;
  name: string;
  cpuPercent?: number;
  memoryPercent?: number;
}
