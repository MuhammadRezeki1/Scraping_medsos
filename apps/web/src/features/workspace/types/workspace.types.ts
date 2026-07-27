export interface WorkspaceItem {
  id: string;
  name: string;
  organization: string;
  plan: string;
  status: string;
  users: Array<{ role: { name: string } }>;
  _count: {
    users: number;
    investigations: number;
    engines: number;
    runtimes: number;
    browsers: number;
  };
}

export interface WorkspaceMember {
  userId: string;
  workspaceId: string;
  role: { id: string; name: string };
  user: {
    id: string;
    name: string;
    email: string;
    active: boolean;
  };
}

export interface CreateWorkspaceInput {
  id: string;
  name: string;
  organization: string;
  plan?: string;
}
