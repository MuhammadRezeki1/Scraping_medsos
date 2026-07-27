import { api } from "../../../services/api";
import { BrowserOverview, CreateBrowserSessionInput } from "../types/browser.types";

export const browserService = {
  getOverview: (workspaceId: string): Promise<BrowserOverview> =>
    api.get("/browser", { params: { workspaceId } }),
  createSession: (_workspaceId: string, input: CreateBrowserSessionInput) =>
    api.post("/browser/session", input),
  restart: (_workspaceId: string, id: string) =>
    api.post(`/browser/${encodeURIComponent(id)}/restart`),
  release: (_workspaceId: string, id: string) =>
    api.post(`/browser/${encodeURIComponent(id)}/release`),
};
