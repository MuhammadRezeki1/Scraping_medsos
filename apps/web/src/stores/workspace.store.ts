import { create } from "zustand";
import { UserProfile } from "../features/auth/types/auth.types";

export interface Workspace {
  id: string;
  name: string;
  description?: string;
}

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

    const workspaces =
      user.workspaces?.length > 0
        ? user.workspaces
        : [{ id: user.workspaceId, name: user.workspaceName }];
    const allowedWorkspaceIds =
      user.assignedWorkspaceIds.length > 0 ? user.assignedWorkspaceIds : [user.workspaceId];
    const nextWorkspaceId = allowedWorkspaceIds.includes(user.workspaceId)
      ? user.workspaceId
      : allowedWorkspaceIds[0] ?? null;
    const nextWorkspace =
      workspaces.find((workspace) => workspace.id === nextWorkspaceId) ?? null;

    set({
      workspaces,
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
    set((state) => ({
      workspaces: state.workspaces.some(({ id }) => id === workspace.id)
        ? state.workspaces
        : [...state.workspaces, workspace],
      allowedWorkspaceIds: state.allowedWorkspaceIds.includes(workspace.id)
        ? state.allowedWorkspaceIds
        : [...state.allowedWorkspaceIds, workspace.id],
    })),

  resetWorkspace: () => {
    set({
      workspaces: [],
      activeWorkspaceId: null,
      activeWorkspace: null,
      allowedWorkspaceIds: [],
    });
  },
}));
