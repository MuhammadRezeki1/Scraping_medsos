export type UserRole = "Owner" | "Administrator" | "Operator" | "Analyst" | "Viewer";

export interface UserPermission {
  id: string;
  name: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  role: UserRole;
  workspaceId: string;
  workspaceName: string;
  assignedWorkspaceIds: string[];
  workspaces: Array<{ id: string; name: string }>;
  permissions: string[];
}

export interface AuthSession {
  user: UserProfile;
  token: string;
  refreshToken: string;
  expiresAt: string;
  refreshExpiresAt: string;
}

export interface WorkspaceAuthContext {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  permissions: string[];
  workspaceIds: string[];
  defaultWorkspaceId: string;
}

export interface LoginCredentials {
  email: string;
  password: string;
  rememberMe?: boolean | undefined;
}
