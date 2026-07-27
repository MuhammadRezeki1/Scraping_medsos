import { api } from "../../../services/api";
import {
  CreateInvestigationInput,
  InvestigationOverview,
} from "../types/investigation.types";

export const investigationService = {
  getOverview: (workspaceId: string): Promise<InvestigationOverview> =>
    api.get("/investigations", { params: { workspaceId } }),
  create: (_workspaceId: string, input: CreateInvestigationInput) =>
    api.post("/investigations", input),
  run: (_workspaceId: string, id: string) =>
    api.post(`/investigations/${encodeURIComponent(id)}/run`),
  pause: (_workspaceId: string, id: string) =>
    api.post(`/investigations/${encodeURIComponent(id)}/pause`),
  stop: (_workspaceId: string, id: string) =>
    api.post(`/investigations/${encodeURIComponent(id)}/stop`),
};
