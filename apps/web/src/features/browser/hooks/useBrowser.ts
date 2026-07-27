import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { browserService } from "../services/browser.service";
import { CreateBrowserSessionInput } from "../types/browser.types";

export function useBrowser(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "browser"],
    queryFn: () => browserService.getOverview(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
}

export function useBrowserActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "browser"] });

  return {
    createMutation: useMutation({
      mutationFn: (input: CreateBrowserSessionInput) =>
        browserService.createSession(workspaceId, input),
      onSuccess: invalidate,
    }),
    restartMutation: useMutation({
      mutationFn: (id: string) => browserService.restart(workspaceId, id),
      onSuccess: invalidate,
    }),
    releaseMutation: useMutation({
      mutationFn: (id: string) => browserService.release(workspaceId, id),
      onSuccess: invalidate,
    }),
  };
}
