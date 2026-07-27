import {
  ReportAiJobStatus,
  ReportAiJobType,
} from "@prisma/client";
import { ReportAiJobProcessor } from "./report-ai-job.processor";

describe("ReportAiJobProcessor", () => {
  const prisma = {
    reportAiJob: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };
  const reports = {
    summarizeScraping: jest.fn(),
    generateIntelligence: jest.fn(),
  };
  const processor = new ReportAiJobProcessor(prisma as never, reports as never);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.reportAiJob.findUnique.mockResolvedValue({
      id: "ai-job-1",
      workspaceId: "workspace-1",
      userId: "user-1",
      type: ReportAiJobType.ANALYSIS,
      status: ReportAiJobStatus.PROCESSING,
      input: { context: "Analisis isu", jobs: [] },
      startedAt: null,
    });
    prisma.reportAiJob.update.mockResolvedValue({});
  });

  it("runs analysis and stores the completed result", async () => {
    reports.summarizeScraping.mockResolvedValue({ summary: "Selesai" });

    await processor.process({ jobId: "ai-job-1" });

    expect(reports.summarizeScraping).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      { context: "Analisis isu", jobs: [] },
    );
    expect(prisma.reportAiJob.update).toHaveBeenLastCalledWith({
      where: { id: "ai-job-1" },
      data: expect.objectContaining({
        status: ReportAiJobStatus.COMPLETED,
        result: { summary: "Selesai" },
        finishedAt: expect.any(Date),
      }),
    });
  });

  it("stores a failed terminal state without losing the queue message", async () => {
    reports.summarizeScraping.mockRejectedValue(new Error("provider unavailable"));

    await processor.process({ jobId: "ai-job-1" });

    expect(prisma.reportAiJob.update).toHaveBeenLastCalledWith({
      where: { id: "ai-job-1" },
      data: expect.objectContaining({
        status: ReportAiJobStatus.FAILED,
        errorMessage: "provider unavailable",
        finishedAt: expect.any(Date),
      }),
    });
  });
});
