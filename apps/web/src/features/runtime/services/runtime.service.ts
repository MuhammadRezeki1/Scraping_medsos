import { api } from "../../../services/api";
import { CreateRuntimeInput, RuntimeOverview } from "../types/runtime.types";

export const runtimeService = {
  getOverview: (workspaceId: string): Promise<RuntimeOverview> =>
    api.get("/runtime", { params: { workspaceId } }),
  create: (_workspaceId: string, input: CreateRuntimeInput) =>
    api.post("/runtime", input),
  restart: (_workspaceId: string, id: string) =>
    api.post(`/runtime/${encodeURIComponent(id)}/restart`),
};
