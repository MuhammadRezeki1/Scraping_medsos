import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  AuthSession,
  UserProfile,
  UserRole,
  WorkspaceAuthContext,
} from "../types/auth.types";
import { permissionService } from "../services/permission.service";

interface AuthState {
  session: AuthSession | null;
  isAuthenticated: boolean;
  hasHydrated: boolean;
  user: UserProfile | null;
  activeRole: UserRole | null;

  setSession: (session: AuthSession | null) => void;
  setHasHydrated: (hasHydrated: boolean) => void;
  setWorkspaceContext: (context: WorkspaceAuthContext, workspaceId: string) => void;
  logout: () => void;
  hasPermission: (permission: string) => boolean;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      session: null,
      isAuthenticated: false,
      hasHydrated: false,
      user: null,
      activeRole: null,

      setSession: (session) => {
        set({
          session,
          isAuthenticated: !!session,
          user: session ? session.user : null,
          activeRole: session ? session.user.role : null,
        });
      },

      setHasHydrated: (hasHydrated) => set({ hasHydrated }),

      setWorkspaceContext: (context, workspaceId) => {
        const session = get().session;
        if (!session) return;
        const workspace = session.user.workspaces.find(
          ({ id }) => id === workspaceId,
        );
        const user: UserProfile = {
          ...session.user,
          role: context.role,
          permissions: context.permissions,
          workspaceId,
          workspaceName: workspace?.name ?? session.user.workspaceName,
        };
        set({
          session: { ...session, user },
          user,
          activeRole: context.role,
        });
      },

      logout: () =>
        set({
          session: null,
          isAuthenticated: false,
          user: null,
          activeRole: null,
        }),

      hasPermission: (permission) => {
        const role = get().activeRole;
        if (!role) return false;
        return permissionService.hasEffectivePermission(
          role,
          get().user?.permissions,
          permission
        );
      },
    }),
    {
      name: "sios-auth-storage",
      partialize: (state) => ({
        session: state.session,
        isAuthenticated: state.isAuthenticated,
        user: state.user,
        activeRole: state.activeRole,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
    }
  )
);
