import { UserProfile } from "../types/auth.types";

const DEMO_WORKSPACES = [
  { id: "primary-intel", name: "Primary Intel Operation" },
  { id: "osint-field", name: "OSINT Field Investigation" },
  { id: "cyber-hub", name: "Cyber Intelligence Hub" },
];

export interface MockUserRecord extends UserProfile {
  password: string;
}

export const MOCK_DEMO_USERS: MockUserRecord[] = [
  {
    id: "user-001",
    name: "Operational Director (Owner)",
    email: "owner@sios.local",
    password: "Owner@123",
    role: "Owner",
    workspaceId: "primary-intel",
    workspaceName: "Primary Intel Operation",
    assignedWorkspaceIds: ["primary-intel", "osint-field", "cyber-hub"],
    workspaces: DEMO_WORKSPACES,
    permissions: ["*"],
  },
  {
    id: "user-002",
    name: "System Administrator",
    email: "admin@sios.local",
    password: "Admin@123",
    role: "Administrator",
    workspaceId: "primary-intel",
    workspaceName: "Primary Intel Operation",
    assignedWorkspaceIds: ["primary-intel", "osint-field", "cyber-hub"],
    workspaces: DEMO_WORKSPACES,
    permissions: [
      "user.manage",
      "role.manage",
      "system.manage",
      "integration.manage",
      "engine.integration.manage",
      "dashboard.view",
    ],
  },
  {
    id: "user-003",
    name: "Field Operator",
    email: "operator@sios.local",
    password: "Operator@123",
    role: "Operator",
    workspaceId: "osint-field",
    workspaceName: "OSINT Field Investigation",
    assignedWorkspaceIds: ["osint-field"],
    workspaces: [DEMO_WORKSPACES[1]!],
    permissions: [
      "investigation.create",
      "investigation.run",
      "runtime.view",
      "browser.manage",
      "dashboard.view",
    ],
  },
  {
    id: "user-004",
    name: "Senior Intel Analyst",
    email: "analyst@sios.local",
    password: "Analyst@123",
    role: "Analyst",
    workspaceId: "cyber-hub",
    workspaceName: "Cyber Intelligence Hub",
    assignedWorkspaceIds: ["cyber-hub"],
    workspaces: [DEMO_WORKSPACES[2]!],
    permissions: [
      "data.view",
      "analysis.create",
      "report.create",
      "report.export",
      "dashboard.view",
      "scheduler.view",
      "scheduler.create",
      "scheduler.run",
      "scheduler.pause",
      "scheduler.resume"
    ],
  },
  {
    id: "user-005",
    name: "Executive Auditor (Viewer)",
    email: "viewer@sios.local",
    password: "Viewer@123",
    role: "Viewer",
    workspaceId: "primary-intel",
    workspaceName: "Primary Intel Operation",
    assignedWorkspaceIds: ["primary-intel"],
    workspaces: [DEMO_WORKSPACES[0]!],
    permissions: ["dashboard.view", "report.view", "monitoring.read"],
  },
];
