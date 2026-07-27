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
  role: "Owner" | "Administrator" | "Operator" | "Analyst" | "Viewer";
}
