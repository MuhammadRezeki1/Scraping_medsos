import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  Prisma,
  ReportAiJobStatus,
  ReportAiJobType,
} from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import type { SummarizeReportScrapingDto } from "./dto/report.dto";
import { ReportAiQueueService } from "./report-ai-queue.service";

@Injectable()
export class ReportAiJobService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: ReportAiQueueService,
  ) {}

  async create(
    workspaceId: string,
    userId: string,
    type: ReportAiJobType,
    input: SummarizeReportScrapingDto,
  ) {
    const job = await this.prisma.reportAiJob.create({
      data: {
        workspaceId,
        userId,
        type,
        input: this.json(input),
      },
    });

    try {
      await this.queue.publish({ jobId: job.id });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "AI report queue is unavailable";
      await this.prisma.reportAiJob.update({
        where: { id: job.id },
        data: {
          status: ReportAiJobStatus.FAILED,
          errorMessage: message,
          finishedAt: new Date(),
        },
      });
      throw new ServiceUnavailableException(message);
    }

    return this.ticket(job);
  }

  async status(workspaceId: string, userId: string, id: string) {
    const job = await this.prisma.reportAiJob.findFirst({
      where: { id, workspaceId, userId },
    });
    if (!job) throw new NotFoundException("AI report job not found");
    return {
      ...this.ticket(job),
      result: job.result,
      errorMessage: job.errorMessage,
      startedAt: job.startedAt?.toISOString() ?? null,
      finishedAt: job.finishedAt?.toISOString() ?? null,
    };
  }

  private ticket(job: {
    id: string;
    type: ReportAiJobType;
    status: ReportAiJobStatus;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: job.id,
      type: job.type,
      status: job.status,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    };
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
