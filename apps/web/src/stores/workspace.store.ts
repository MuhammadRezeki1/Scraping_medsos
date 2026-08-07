import { create } from "zustand";
import { UserProfile } from "../features/auth/types/auth.types";

export interface Workspace {
  id: string;
  name: string;
  description?: string;
}

const PRIMARY_WORKSPACE_ID = "primary-intel";

interface WorkspaceState {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  activeWorkspace: Workspace | null;
  allowedWorkspaceIds: string[];
  initializeForUser: (user: UserProfile | null) => void;
  setActiveWorkspace: (workspaceId: string, onInvalidateCache?: () => void) => boolean;
  addWorkspace: (workspace: Workspace) => void;
  resetWorkspace: () => void;
}

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  workspaces: [],
  activeWorkspaceId: null,
  activeWorkspace: null,
  allowedWorkspaceIds: [],

  initializeForUser: (user) => {
    if (!user) {
      set({
        workspaces: [],
        activeWorkspaceId: null,
        activeWorkspace: null,
        allowedWorkspaceIds: [],
      });
      return;
    }

    const profileWorkspaces =
      user.workspaces?.length > 0
        ? user.workspaces
        : [{ id: user.workspaceId, name: user.workspaceName }];
    const primaryWorkspace = profileWorkspaces.find(
      (workspace) =>
        workspace.id === PRIMARY_WORKSPACE_ID ||
        workspace.name.trim().toLowerCase() === "primary intel operation",
    ) ?? { id: PRIMARY_WORKSPACE_ID, name: "Primary Intel Operation" };
    const nextWorkspace = primaryWorkspace;
    const fixedWorkspaces = nextWorkspace ? [nextWorkspace] : [];
    const allowedWorkspaceIds = nextWorkspace ? [nextWorkspace.id] : [];

    set({
      workspaces: fixedWorkspaces,
      activeWorkspaceId: nextWorkspace?.id ?? null,
      activeWorkspace: nextWorkspace,
      allowedWorkspaceIds,
    });
  },

  setActiveWorkspace: (workspaceId, onInvalidateCache) => {
    let wasChanged = false;

    set((state) => {
      if (!state.allowedWorkspaceIds.includes(workspaceId)) return state;

      const found = state.workspaces.find((workspace) => workspace.id === workspaceId);
      if (!found || found.id === state.activeWorkspaceId) return state;

      wasChanged = true;
      return { activeWorkspaceId: found.id, activeWorkspace: found };
    });

    if (wasChanged && onInvalidateCache) {
      onInvalidateCache();
    }

    return wasChanged;
  },

  addWorkspace: (workspace) =>
    set((state) =>
      workspace.id === PRIMARY_WORKSPACE_ID
        ? {
            workspaces: [workspace],
            activeWorkspaceId: workspace.id,
            activeWorkspace: workspace,
            allowedWorkspaceIds: [workspace.id],
          }
        : state,
    ),

  resetWorkspace: () => {
    set({
      workspaces: [],
      activeWorkspaceId: null,
      activeWorkspace: null,
      allowedWorkspaceIds: [],
    });
  },
}));
