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
      "scheduler.resume",
    ],
  },
];
