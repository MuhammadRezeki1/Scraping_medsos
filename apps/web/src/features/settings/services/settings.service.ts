import { api } from "../../../services/api";
import {
  CreateUserInput,
  AiRouteInput,
  AiRouteProfile,
  SettingsOverview,
  UserListItem,
} from "../types/settings.types";

export const settingsService = {
  getOverview: (workspaceId: string): Promise<SettingsOverview> =>
    api.get("/settings", { params: { workspaceId } }),
  listUsers: (workspaceId: string): Promise<UserListItem[]> =>
    api.get("/users", { params: { workspaceId } }),
  createUser: (_workspaceId: string, input: CreateUserInput) => api.post("/users", input),
  deleteUser: (_workspaceId: string, id: string): Promise<{ id: string; deleted: boolean }> =>
    api.delete(`/users/${id}`),
  listAiRoutes: (): Promise<AiRouteProfile[]> => api.get("/ai-routing"),
  createAiRoute: (input: AiRouteInput): Promise<AiRouteProfile> => api.post("/ai-routing", input),
  updateAiRoute: (id: string, input: Partial<AiRouteInput>): Promise<AiRouteProfile> =>
    api.put(`/ai-routing/${id}`, input),
  deleteAiRoute: (id: string): Promise<{ deleted: boolean }> => api.delete(`/ai-routing/${id}`),
  testAiRoute: (id: string): Promise<AiRouteProfile> => api.post(`/ai-routing/${id}/test`),
  activateAiRouteCombo: (id: string, combo: string): Promise<AiRouteProfile> =>
    api.post(`/ai-routing/${id}/activate`, { combo }),
  testAllAiRouteCombos: (id: string): Promise<AiRouteProfile> =>
    api.post(`/ai-routing/${id}/test-all`),
  discoverAiRouteCombos: (id: string): Promise<AiRouteProfile> =>
    api.post(`/ai-routing/${id}/discover`),
};
