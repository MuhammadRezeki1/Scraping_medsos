import { Injectable, Logger } from "@nestjs/common";
import {
  Prisma,
  ReportAiJobStatus,
  ReportAiJobType,
} from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import type { SummarizeReportScrapingDto } from "./dto/report.dto";
import { ReportService } from "./report.service";

export interface ReportAiQueueMessage {
  jobId: string;
}

@Injectable()
export class ReportAiJobProcessor {
  private readonly logger = new Logger(ReportAiJobProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportService,
  ) {}

  async process(message: ReportAiQueueMessage): Promise<void> {
    const job = await this.prisma.reportAiJob.findUnique({
      where: { id: message.jobId },
    });
    if (!job || job.status !== ReportAiJobStatus.PROCESSING) return;

    await this.prisma.reportAiJob.update({
      where: { id: job.id },
      data: { startedAt: job.startedAt ?? new Date(), errorMessage: null },
    });

    try {
      const input = job.input as unknown as SummarizeReportScrapingDto;
      const result =
        job.type === ReportAiJobType.INTELLIGENCE
          ? await this.reports.generateIntelligence(job.workspaceId, job.userId, input)
          : await this.reports.summarizeScraping(job.workspaceId, job.userId, input);

      await this.prisma.reportAiJob.update({
        where: { id: job.id },
        data: {
          status: ReportAiJobStatus.COMPLETED,
          result: this.json(result),
          finishedAt: new Date(),
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "AI report job failed";
      this.logger.error(`AI report job ${job.id} failed: ${message}`);
      await this.prisma.reportAiJob.update({
        where: { id: job.id },
        data: {
          status: ReportAiJobStatus.FAILED,
          errorMessage: message.slice(0, 2000),
          finishedAt: new Date(),
        },
      });
    }
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
