import {
  ReportAiJobStatus,
  ReportAiJobType,
} from "@prisma/client";
import { ReportAiJobService } from "./report-ai-job.service";

describe("ReportAiJobService", () => {
  const now = new Date("2026-07-27T00:00:00.000Z");
  const prisma = {
    reportAiJob: {
      create: jest.fn(),
      update: jest.fn(),
      findFirst: jest.fn(),
    },
  };
  const queue = {
    publish: jest.fn(),
  };
  const service = new ReportAiJobService(prisma as never, queue as never);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.reportAiJob.create.mockResolvedValue({
      id: "ai-job-1",
      type: ReportAiJobType.ANALYSIS,
      status: ReportAiJobStatus.PROCESSING,
      createdAt: now,
      updatedAt: now,
    });
    queue.publish.mockResolvedValue(undefined);
  });

  it("persists a processing job and publishes only its id", async () => {
    const result = await service.create(
      "workspace-1",
      "user-1",
      ReportAiJobType.ANALYSIS,
      { context: "Analisis isu", jobs: [] },
    );

    expect(prisma.reportAiJob.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: "workspace-1",
        userId: "user-1",
        type: ReportAiJobType.ANALYSIS,
      }),
    });
    expect(queue.publish).toHaveBeenCalledWith({ jobId: "ai-job-1" });
    expect(result).toEqual(
      expect.objectContaining({
        id: "ai-job-1",
        status: ReportAiJobStatus.PROCESSING,
      }),
    );
  });

  it("returns a terminal result scoped to workspace and user", async () => {
    prisma.reportAiJob.findFirst.mockResolvedValue({
      id: "ai-job-1",
      type: ReportAiJobType.ANALYSIS,
      status: ReportAiJobStatus.COMPLETED,
      result: { summary: "Selesai" },
      errorMessage: null,
      startedAt: now,
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const result = await service.status("workspace-1", "user-1", "ai-job-1");

    expect(prisma.reportAiJob.findFirst).toHaveBeenCalledWith({
      where: {
        id: "ai-job-1",
        workspaceId: "workspace-1",
        userId: "user-1",
      },
    });
    expect(result.result).toEqual({ summary: "Selesai" });
    expect(result.status).toBe(ReportAiJobStatus.COMPLETED);
  });
});
