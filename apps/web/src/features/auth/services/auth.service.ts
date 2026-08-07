import {
  AuthSession,
  LoginCredentials,
  WorkspaceAuthContext,
} from "../types/auth.types";
import { api } from "../../../services/api";
import { MOCK_DEMO_USERS } from "./mock-user.repo";

class AuthService {
  async login(credentials: LoginCredentials, signal?: AbortSignal): Promise<AuthSession> {
    return api.post("/auth/login", credentials, signal ? { signal } : undefined);
  }

  async loginAsDemoUser(email: string): Promise<AuthSession> {
    const userRecord = MOCK_DEMO_USERS.find(
      (u) => u.email.toLowerCase() === email.toLowerCase()
    );

    if (!userRecord) {
      throw new Error(`Demo user dengan email ${email} tidak ditemukan.`);
    }

    return this.login({ email: userRecord.email, password: userRecord.password });
  }

  async logout(): Promise<void> {
    await api.post("/auth/logout");
  }

  async context(): Promise<WorkspaceAuthContext> {
    return api.get("/auth/context");
  }
}

export const authService = new AuthService();
