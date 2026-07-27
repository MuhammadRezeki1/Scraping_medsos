import { api } from "../../../services/api";
import {
  CreateUserInput,
  SettingsOverview,
  UserListItem,
} from "../types/settings.types";

export const settingsService = {
  getOverview: (workspaceId: string): Promise<SettingsOverview> =>
    api.get("/settings", { params: { workspaceId } }),
  listUsers: (workspaceId: string): Promise<UserListItem[]> =>
    api.get("/users", { params: { workspaceId } }),
  createUser: (_workspaceId: string, input: CreateUserInput) =>
    api.post("/users", input),
};
