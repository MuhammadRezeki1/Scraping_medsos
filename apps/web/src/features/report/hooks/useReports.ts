import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { reportService } from "../services/report.service";
import {
  CreateReportInput,
  ScrapingPlatform,
  ScrapingJobReference,
  StartScrapingInput,
} from "../types/report.types";

export function useReports(workspaceId: string | null) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "reports"],
    queryFn: () => reportService.getOverview(workspaceId as string),
    enabled: Boolean(workspaceId),
  });
}

export function useScrapingBatchResults(
  workspaceId: string | null,
  jobs: ScrapingJobReference[],
) {
  return useQuery({
    queryKey: [
      "workspace",
      workspaceId,
      "reports",
      "scraping-results",
      jobs.map((job) => job.registryJobId),
    ],
    queryFn: () => reportService.scrapingResults(jobs),
    enabled: Boolean(workspaceId && jobs.length > 0),
    refetchInterval: (query) => {
      const data = query.state.data;
      return data && data.pending === 0 ? false : 3_000;
    },
  });
}

export function useReportAiJob(
  workspaceId: string | null,
  jobId: string | null,
) {
  return useQuery({
    queryKey: ["workspace", workspaceId, "reports", "ai-job", jobId],
    queryFn: () => reportService.aiJobStatus(jobId as string),
    enabled: Boolean(workspaceId && jobId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "COMPLETED" || status === "FAILED" ? false : 1_500;
    },
  });
}

export function useReportActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["workspace", workspaceId, "reports"] });

  return {
    createMutation: useMutation({
      mutationFn: (input: CreateReportInput) => reportService.create(workspaceId, input),
      onSuccess: invalidate,
    }),
    publishMutation: useMutation({
      mutationFn: (id: string) => reportService.publish(workspaceId, id),
      onSuccess: invalidate,
    }),
    generateMutation: useMutation({
      mutationFn: (id: string) => reportService.generate(workspaceId, id),
      onSuccess: invalidate,
    }),
    approveMutation: useMutation({
      mutationFn: (id: string) => reportService.approve(workspaceId, id),
      onSuccess: invalidate,
    }),
    exportMutation: useMutation({
      mutationFn: (id: string) => reportService.export(workspaceId, id),
      onSuccess: (result) => {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(result.report, null, 2)], {
            type: "application/json",
          })
        );
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = result.filename;
        anchor.click();
        URL.revokeObjectURL(url);
      },
    }),
    detailMutation: useMutation({
      mutationFn: (id: string) => reportService.detail(workspaceId, id),
    }),
    scrapingMutation: useMutation({
      mutationFn: (input: StartScrapingInput) =>
        reportService.startScraping(workspaceId, input),
      onSuccess: () => {
        queryClient.invalidateQueries({
          queryKey: ["workspace", workspaceId, "engine-jobs"],
        });
        queryClient.invalidateQueries({
          queryKey: ["workspace", workspaceId, "monitoring", "scraping-runs"],
        });
      },
    }),
    summarizeMutation: useMutation({
      mutationFn: (input: {
        context: string;
        jobs: ScrapingJobReference[];
      }) => reportService.summarizeScraping(input),
    }),
    enrichCommentsMutation: useMutation({
      mutationFn: (input: {
        investigationId: string;
        commentLimits: Partial<Record<ScrapingPlatform, number>>;
        jobs: ScrapingJobReference[];
      }) => reportService.enrichComments(input),
    }),
    intelligenceMutation: useMutation({
      mutationFn: (input: {
        context: string;
        jobs: ScrapingJobReference[];
      }) => reportService.generateIntelligence(input),
    }),
  };
}
