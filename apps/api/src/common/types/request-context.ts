import type { Request } from "express";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: string;
  permissions: string[];
  workspaceIds: string[];
  defaultWorkspaceId: string;
  sessionId?: string;
  memberships?: Array<{
    workspaceId: string;
    role: string;
    permissions: string[];
  }>;
}

export interface RequestContext extends Request {
  user: AuthenticatedUser;
  workspaceId: string;
}
