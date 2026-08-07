import { useAuthStore } from "../stores/auth.store";
import { authService } from "../services/auth.service";
import { LoginCredentials } from "../types/auth.types";
import { useState } from "react";

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function useAuth() {
  const {
    session,
    isAuthenticated,
    user,
    activeRole,
    setSession,
    setWorkspaceContext,
    logout: clearStore,
    hasPermission,
  } =
    useAuthStore();

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const login = async (credentials: LoginCredentials, signal?: AbortSignal) => {
    setIsLoading(true);
    setError(null);
    try {
      const newSession = await authService.login(credentials, signal);
      setSession(newSession);
      return newSession;
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Gagal masuk. Silakan coba lagi."));
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const loginAsDemo = async (email: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const newSession = await authService.loginAsDemoUser(email);
      setSession(newSession);
      return newSession;
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Gagal masuk dengan akun demo."));
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    setIsLoading(true);
    try {
      await authService.logout();
    } catch {
      // Local session must still be cleared when the API session already expired.
    } finally {
      clearStore();
      setIsLoading(false);
    }
  };

  const refreshWorkspaceContext = async (workspaceId: string) => {
    const context = await authService.context();
    setWorkspaceContext(context, workspaceId);
    return context;
  };

  return {
    session,
    isAuthenticated,
    user,
    role: activeRole,
    isLoading,
    error,
    login,
    loginAsDemo,
    logout,
    refreshWorkspaceContext,
    hasPermission,
  };
}
