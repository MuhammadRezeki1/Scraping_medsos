import { api } from "../../../services/api";
import type {
  AlertItem,
  AlertRule,
  CreateAlertRuleInput,
} from "../types/alert.types";

export const alertService = {
  list: (workspaceId: string): Promise<AlertItem[]> =>
    api.get("/alerts", { params: { workspaceId } }),
  rules: (workspaceId: string): Promise<AlertRule[]> =>
    api.get("/alerts/rules", { params: { workspaceId } }),
  acknowledge: (_workspaceId: string, id: string) =>
    api.post(`/alerts/${encodeURIComponent(id)}/acknowledge`),
  resolve: (_workspaceId: string, id: string) =>
    api.post(`/alerts/${encodeURIComponent(id)}/resolve`),
  createRule: (_workspaceId: string, input: CreateAlertRuleInput) =>
    api.post("/alerts/rules", input),
};
