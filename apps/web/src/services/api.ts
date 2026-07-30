import axios, {
  type AxiosError,
  type InternalAxiosRequestConfig,
} from "axios";
import { useAuthStore } from "../features/auth/stores/auth.store";
import type { AuthSession } from "../features/auth/types/auth.types";
import { useWorkspaceStore } from "../stores/workspace.store";

interface RetryableRequest extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

type RefreshResponse = Pick<
  AuthSession,
  "token" | "refreshToken" | "expiresAt" | "refreshExpiresAt"
>;

const baseURL = process.env.NEXT_PUBLIC_API_URL || "/api/v1";
let refreshPromise: Promise<RefreshResponse> | null = null;

function refreshFailureInvalidatesSession(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const status = error.response?.status;
  return status === 400 || status === 401 || status === 403;
}

export const api = axios.create({
  baseURL,
  timeout: 10000,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().session?.token;
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const workspaceId = useWorkspaceStore.getState().activeWorkspaceId;
  if (workspaceId && config.headers) {
    config.headers["x-workspace-id"] = workspaceId;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response.data,
  async (error: AxiosError<{ message?: string }>) => {
    const request = error.config as RetryableRequest | undefined;
    const session = useAuthStore.getState().session;
    const isAuthRequest = request?.url?.includes("/auth/login") ||
      request?.url?.includes("/auth/refresh");

    if (
      error.response?.status === 401 &&
      request &&
      !request._retry &&
      !isAuthRequest &&
      session?.refreshToken
    ) {
      request._retry = true;
      refreshPromise ??= axios
        .post<RefreshResponse>(`${baseURL}/auth/refresh`, {
          refreshToken: session.refreshToken,
        })
        .then(({ data }) => data)
        .finally(() => {
          refreshPromise = null;
        });

      try {
        const refreshed = await refreshPromise;
        useAuthStore.getState().setSession({ ...session, ...refreshed });
        request.headers.Authorization = `Bearer ${refreshed.token}`;
        return api(request);
      } catch (refreshError) {
        if (refreshFailureInvalidatesSession(refreshError)) {
          useAuthStore.getState().logout();
          useWorkspaceStore.getState().resetWorkspace();
          if (typeof window !== "undefined") window.location.assign("/login");
        }
        throw new Error(
          "Layanan autentikasi sementara tidak tersedia. Sesi Anda tetap disimpan; coba lagi setelah koneksi pulih.",
        );
      }
    }

    const message =
      error.response?.data?.message ??
      error.message ??
      "An unexpected error occurred.";
    return Promise.reject(new Error(message));
  },
);
