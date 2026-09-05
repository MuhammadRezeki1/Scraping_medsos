import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { JobStatus } from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { DatasetService } from "./dataset.service";

@Injectable()
export class DatasetCollectorService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DatasetCollectorService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly datasets: DatasetService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.DATASET_COLLECTOR_ENABLED === "false") {
      this.logger.log("Automatic dataset collector disabled");
      return;
    }
    const interval = Math.max(10_000, Number(process.env.DATASET_COLLECTOR_TICK_MS ?? 15_000));
    this.timer = setInterval(() => void this.tick(), interval);
    this.timer.unref();
    const initial = setTimeout(() => void this.tick(), 5_000);
    initial.unref();
    this.logger.log(`Automatic dataset collector ready (tick ${Math.round(interval / 1000)}s)`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const workspaces = await this.prisma.workspace.findMany({
        where: {
          status: "ACTIVE",
          deletedAt: null,
          ...(process.env.DATASET_COLLECTOR_WORKSPACE_ID
            ? { id: process.env.DATASET_COLLECTOR_WORKSPACE_ID }
            : {}),
        },
        select: { id: true },
      });
      for (const workspace of workspaces) {
        const mergedAliases = await this.datasets.reconcileKeywordAliases(workspace.id);
        if (mergedAliases > 0) {
          this.logger.log(`Merged ${mergedAliases} duplicate dataset keyword alias(es)`);
        }
        const recovered = await this.datasets.recoverStaleKeywordStatuses(workspace.id);
        if (recovered > 0) {
          this.logger.warn(`Recovered ${recovered} stale dataset keyword status(es)`);
        }
        const recoveredSessions = await this.datasets.recoverSessionBlockedKeywords(workspace.id);
        if (recoveredSessions > 0) {
          this.logger.log(
            `Session recovery membuka kembali ${recoveredSessions} dataset keyword untuk backfill`,
          );
        }
        // Queue membership and query modes are configuration state, so keep
        // them synchronized even while an active Schedule Report temporarily
        // owns the engines. Only dispatching is deferred by that priority rule.
        await this.datasets.seedWorkspace(workspace.id);
        await this.datasets.syncOperationalPriorityKeywords(workspace.id);
        if ((await this.datasets.collectorState(workspace.id)).paused) continue;
        const activeScheduledMissions = await this.prisma.schedulerExecution.findMany({
          where: {
            workspaceId: workspace.id,
            status: {
              in: [JobStatus.CREATED, JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING],
            },
          },
          select: { progressState: true },
        });
        // Schedule Report remains above the automatic collector while it can still
        // dispatch engine work. Once it reaches report generation all source and
        // comment jobs are terminal, so keeping every engine idle no longer serves
        // the priority rule and unnecessarily stalls the keyword queue.
        if (
          activeScheduledMissions.some((mission) =>
            scheduledMissionNeedsEngine(mission.progressState),
          )
        ) {
          continue;
        }
        const collectorScope = await this.datasets.collectorScope(workspace.id);
        if (collectorScope === "all") {
          const backfill = await this.datasets.backfillMasterTopics(workspace.id);
          if (backfill.mapped > 0) {
            this.logger.log(
              `Dataset topic backfill: ${backfill.mapped}/${backfill.checked} post terpetakan`,
            );
          }
        }
        if ((await this.datasets.activeCollectorJobCount(workspace.id)) > 0) continue;
        const membership = await this.prisma.userWorkspace.findFirst({
          where: { workspaceId: workspace.id, user: { active: true } },
          orderBy: { createdAt: "asc" },
          select: { userId: true },
        });
        if (!membership) {
          this.logger.warn(
            `Workspace ${workspace.id} tidak memiliki user aktif untuk audit collector`,
          );
          continue;
        }
        try {
          const keywordJob = await this.datasets.runNextKeyword(workspace.id, membership.userId);
          if (keywordJob) {
            this.logger.log(
              `Dataset keyword: ${keywordJob.keyword} -> ${keywordJob.platform} (harvest budget ${keywordJob.maxPosts})`,
            );
            continue;
          }
          if (collectorScope === "priority") {
            continue;
          }
          const dispatched = await this.datasets.runNextCorpusSource(
            workspace.id,
            membership.userId,
          );
          this.logger.log(
            `Dataset corpus: ${dispatched.source} @${dispatched.username} -> ${dispatched.platform} (20 post maksimum)`,
          );
        } catch (error) {
          this.logger.warn(
            `Dataset corpus gagal dispatch: ${
              error instanceof Error ? error.message : "unknown error"
            }`,
          );
        }
      }
    } finally {
      this.running = false;
    }
  }
}

export function scheduledMissionNeedsEngine(progressState: unknown): boolean {
  if (!progressState || typeof progressState !== "object" || Array.isArray(progressState)) {
    return true;
  }
  const currentPlatform = (progressState as Record<string, unknown>).currentPlatform;
  return currentPlatform !== "report" && currentPlatform !== "completed";
}
