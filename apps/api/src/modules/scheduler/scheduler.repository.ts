import { Injectable } from "@nestjs/common";
import { JobStatus, QueuePriority, SchedulerStatus, type Prisma } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

@Injectable()
export class SchedulerRepository {
  constructor(private readonly prisma: PrismaService) {}

  list(workspaceId: string) {
    return this.prisma.scheduler.findMany({
      where: { workspaceId, deletedAt: null },
      include: {
        investigation: { select: { id: true, title: true } },
        _count: { select: { executions: true, queueItems: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  findById(workspaceId: string, id: string) {
    return this.prisma.scheduler.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: {
        investigation: true,
        histories: { orderBy: { createdAt: "desc" }, take: 100 },
        executions: { orderBy: { createdAt: "desc" }, take: 100 },
        queueItems: { orderBy: { createdAt: "desc" }, take: 100 },
      },
    });
  }

  findByName(workspaceId: string, name: string) {
    return this.prisma.scheduler.findFirst({
      where: {
        workspaceId,
        name: { equals: name, mode: "insensitive" },
        deletedAt: null,
      },
      select: { id: true },
    });
  }

  findInvestigation(workspaceId: string, id: string) {
    return this.prisma.investigation.findFirst({
      where: { id, workspaceId, deletedAt: null },
      select: { id: true },
    });
  }

  findDue(now: Date) {
    return this.prisma.scheduler.findMany({
      where: {
        status: SchedulerStatus.SCHEDULED,
        deletedAt: null,
        nextRunAt: { lte: now },
      },
      include: {
        investigation: { select: { createdBy: true } },
      },
      orderBy: { nextRunAt: "asc" },
      take: 50,
    });
  }

  findExecution(workspaceId: string, id: string) {
    return this.prisma.schedulerExecution.findFirst({
      where: { id, workspaceId },
      include: {
        engineJobs: {
          include: {
            engine: { select: { platform: true } },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });
  }

  async hasActiveExecution(workspaceId: string, schedulerId: string) {
    return (
      (await this.prisma.schedulerExecution.count({
        where: {
          workspaceId,
          schedulerId,
          status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] },
        },
      })) > 0
    );
  }

  findActiveExecution(workspaceId: string, schedulerId: string) {
    return this.prisma.schedulerExecution.findFirst({
      where: {
        workspaceId,
        schedulerId,
        status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] },
      },
      include: {
        engineJobs: {
          include: { engine: { select: { platform: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  cancelActiveExecution(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    durationMs: number,
    schedulerStatus: SchedulerStatus,
    nextRunAt: Date | null,
  ) {
    const now = new Date();
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: {
          status: JobStatus.CANCELLED,
          errorMessage: "Dihentikan oleh operator",
          finishedAt: now,
          durationMs,
        },
      }),
      this.prisma.engineJob.updateMany({
        where: {
          workspaceId,
          schedulerExecutionId: executionId,
          status: {
            in: [JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING],
          },
        },
        data: {
          status: JobStatus.CANCELLED,
          errorMessage: "Dihentikan oleh operator",
          finishedAt: now,
        },
      }),
      this.prisma.schedulerQueue.updateMany({
        where: {
          workspaceId,
          schedulerId,
          status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] },
        },
        data: { status: JobStatus.CANCELLED },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: schedulerStatus, nextRunAt },
      }),
      this.prisma.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Scheduler execution stopped by operator",
          status: schedulerStatus,
          detail: executionId,
        },
      }),
    ]);
  }

  resetStaleActiveStatus(workspaceId: string, schedulerId: string, nextRunAt: Date | null) {
    return this.prisma.$transaction(async (transaction) => {
      const activeExecutions = await transaction.schedulerExecution.count({
        where: {
          workspaceId,
          schedulerId,
          status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] },
        },
      });
      if (activeExecutions > 0) return false;

      const updated = await transaction.scheduler.updateMany({
        where: {
          id: schedulerId,
          workspaceId,
          status: { in: [SchedulerStatus.QUEUED, SchedulerStatus.RUNNING] },
        },
        data: { status: SchedulerStatus.SCHEDULED, nextRunAt },
      });
      if (updated.count === 0) return false;

      await transaction.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Stale scheduler status cleared by operator",
          status: SchedulerStatus.SCHEDULED,
          detail: "No queued or running execution remained",
        },
      });
      return true;
    });
  }

  cancelExecutionEngineJobs(workspaceId: string, executionId: string) {
    return this.prisma.engineJob.updateMany({
      where: {
        workspaceId,
        schedulerExecutionId: executionId,
        status: {
          in: [JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING],
        },
      },
      data: {
        status: JobStatus.CANCELLED,
        errorMessage: "Dihentikan oleh operator",
        finishedAt: new Date(),
      },
    });
  }

  create(data: Prisma.SchedulerUncheckedCreateInput) {
    return this.prisma.scheduler.create({
      data: {
        ...data,
        histories: {
          create: {
            workspaceId: data.workspaceId,
            event: "Scheduler created",
            status: SchedulerStatus.CREATED,
          },
        },
      },
    });
  }

  update(workspaceId: string, id: string, data: Prisma.SchedulerUpdateInput) {
    return this.prisma.scheduler.update({ where: { id, workspaceId }, data });
  }

  transition(workspaceId: string, id: string, status: SchedulerStatus, event: string) {
    return this.prisma.$transaction(async (transaction) => {
      const scheduler = await transaction.scheduler.update({
        where: { id, workspaceId },
        data: { status },
      });
      await transaction.schedulerHistory.create({
        data: { workspaceId, schedulerId: id, event, status },
      });
      return scheduler;
    });
  }

  softDelete(workspaceId: string, id: string) {
    return this.prisma.scheduler.update({
      where: { id, workspaceId },
      data: { status: SchedulerStatus.CANCELLED, deletedAt: new Date() },
    });
  }

  clearIpoleksSchedule(workspaceId: string, id: string) {
    return this.prisma.scheduler.update({
      where: { id, workspaceId },
      data: {
        status: SchedulerStatus.PAUSED,
        nextRunAt: null,
        deletedAt: null,
      },
    });
  }

  enqueue(
    workspaceId: string,
    schedulerId: string,
    investigationId: string,
    priority: QueuePriority,
    payload: Prisma.InputJsonValue,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const execution = await transaction.schedulerExecution.create({
        data: {
          workspaceId,
          schedulerId,
          investigationId,
          status: JobStatus.QUEUED,
        },
      });
      const queue = await transaction.schedulerQueue.create({
        data: {
          workspaceId,
          schedulerId,
          priority,
          payload,
          status: JobStatus.QUEUED,
        },
      });
      await transaction.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: SchedulerStatus.QUEUED, lastRunAt: new Date() },
      });
      await transaction.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Scheduler queued",
          status: SchedulerStatus.QUEUED,
          detail: execution.id,
        },
      });
      return { execution, queue };
    });
  }

  markDispatchFailed(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    queueId: string,
    message: string,
  ) {
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: {
          status: JobStatus.FAILED,
          errorMessage: message,
          finishedAt: new Date(),
        },
      }),
      this.prisma.schedulerQueue.update({
        where: { id: queueId },
        data: { status: JobStatus.FAILED },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: SchedulerStatus.FAILED },
      }),
    ]);
  }

  markDispatched(
    workspaceId: string,
    schedulerId: string,
    status: SchedulerStatus,
    nextRunAt: Date | null,
  ) {
    return this.prisma.scheduler.update({
      where: { id: schedulerId, workspaceId },
      data: { status, nextRunAt, lastRunAt: new Date() },
    });
  }

  markRunning(workspaceId: string, schedulerId: string, executionId: string, queueId: string) {
    const now = new Date();
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: { status: JobStatus.RUNNING, startedAt: now },
      }),
      this.prisma.schedulerQueue.update({
        where: { id: queueId },
        data: { status: JobStatus.RUNNING, lockedAt: now },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: SchedulerStatus.RUNNING },
      }),
    ]);
  }

  markCompleted(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    queueId: string,
    durationMs: number,
    schedulerStatus: SchedulerStatus,
    detail: string,
  ) {
    const now = new Date();
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: {
          status: JobStatus.COMPLETED,
          finishedAt: now,
          durationMs,
        },
      }),
      this.prisma.schedulerQueue.update({
        where: { id: queueId },
        data: { status: JobStatus.COMPLETED },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: schedulerStatus },
      }),
      this.prisma.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Scheduled engine job dispatched",
          status: schedulerStatus,
          detail,
        },
      }),
    ]);
  }

  markExecutionFailed(
    workspaceId: string,
    schedulerId: string,
    executionId: string,
    queueId: string,
    message: string,
    durationMs: number,
    recurring: boolean,
  ) {
    const now = new Date();
    const schedulerStatus = recurring ? SchedulerStatus.SCHEDULED : SchedulerStatus.FAILED;
    return this.prisma.$transaction([
      this.prisma.schedulerExecution.update({
        where: { id: executionId },
        data: {
          status: JobStatus.FAILED,
          errorMessage: message,
          finishedAt: now,
          durationMs,
        },
      }),
      this.prisma.schedulerQueue.update({
        where: { id: queueId },
        data: { status: JobStatus.FAILED },
      }),
      this.prisma.scheduler.update({
        where: { id: schedulerId, workspaceId },
        data: { status: schedulerStatus },
      }),
      this.prisma.schedulerHistory.create({
        data: {
          workspaceId,
          schedulerId,
          event: "Scheduled engine dispatch failed",
          status: schedulerStatus,
          detail: message,
        },
      }),
    ]);
  }

  history(workspaceId: string, schedulerId: string) {
    return this.prisma.schedulerHistory.findMany({
      where: { workspaceId, schedulerId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  executions(workspaceId: string, schedulerId: string) {
    return this.prisma.schedulerExecution.findMany({
      where: { workspaceId, schedulerId },
      include: {
        engineJobs: {
          include: {
            engine: { select: { platform: true, name: true } },
          },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
  }

  executionDetail(workspaceId: string, schedulerId: string, executionId: string) {
    return this.prisma.schedulerExecution.findFirst({
      where: { id: executionId, workspaceId, schedulerId },
      include: {
        engineJobs: {
          include: {
            engine: { select: { platform: true, name: true } },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });
  }

  async dailyReportForExecution(workspaceId: string, executionId: string) {
    const reports = await this.prisma.report.findMany({
      where: { workspaceId, deletedAt: null },
      select: {
        id: true,
        title: true,
        status: true,
        content: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
      take: 200,
    });
    return (
      reports.find((report) => {
        const content =
          typeof report.content === "object" &&
          report.content !== null &&
          !Array.isArray(report.content)
            ? (report.content as Record<string, unknown>)
            : null;
        const scraping =
          typeof content?.scraping === "object" &&
          content.scraping !== null &&
          !Array.isArray(content.scraping)
            ? (content.scraping as Record<string, unknown>)
            : null;
        return scraping?.source === "scheduler" && scraping.schedulerExecutionId === executionId;
      }) ?? null
    );
  }

  queue(workspaceId: string, schedulerId: string) {
    return this.prisma.schedulerQueue.findMany({
      where: { workspaceId, schedulerId },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
      take: 100,
    });
  }

  async metrics(workspaceId: string, schedulerId: string) {
    const [queued, running, completed, failed, executions] = await this.prisma.$transaction([
      this.prisma.schedulerQueue.count({
        where: { workspaceId, schedulerId, status: JobStatus.QUEUED },
      }),
      this.prisma.schedulerExecution.count({
        where: { workspaceId, schedulerId, status: JobStatus.RUNNING },
      }),
      this.prisma.schedulerExecution.count({
        where: { workspaceId, schedulerId, status: JobStatus.COMPLETED },
      }),
      this.prisma.schedulerExecution.count({
        where: { workspaceId, schedulerId, status: JobStatus.FAILED },
      }),
      this.prisma.schedulerExecution.findMany({
        where: { workspaceId, schedulerId, durationMs: { not: null } },
        select: { durationMs: true, attempt: true },
      }),
    ]);
    const averageDuration =
      executions.length > 0
        ? executions.reduce((sum, item) => sum + (item.durationMs ?? 0), 0) / executions.length
        : 0;
    return {
      queued,
      running,
      completed,
      failed,
      averageDuration,
      retryCount: executions.reduce((sum, item) => sum + Math.max(0, item.attempt - 1), 0),
      successRate: completed + failed > 0 ? completed / (completed + failed) : 0,
    };
  }
}
