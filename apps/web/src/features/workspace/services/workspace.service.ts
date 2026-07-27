import { api } from "../../../services/api";
import type {
  CreateWorkspaceInput,
  WorkspaceItem,
  WorkspaceMember,
} from "../types/workspace.types";

export const workspaceService = {
  list: (workspaceId: string): Promise<WorkspaceItem[]> =>
    api.get("/workspaces", { params: { workspaceId } }),
  members: (workspaceId: string): Promise<WorkspaceMember[]> =>
    api.get(`/workspaces/${encodeURIComponent(workspaceId)}/members`, {
      params: { workspaceId },
    }),
  create: (_workspaceId: string, input: CreateWorkspaceInput): Promise<WorkspaceItem> =>
    api.post("/workspaces", input),
  invite: (workspaceId: string, email: string, role: string) =>
    api.post(`/workspaces/${encodeURIComponent(workspaceId)}/invite`, {
      email,
      role,
    }),
};
