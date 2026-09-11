import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { SchedulerService } from "./scheduler.service";
import { SchedulerRepository } from "./scheduler.repository";

@Injectable()
export class SchedulerClockService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SchedulerClockService.name);
  private timer: NodeJS.Timeout | undefined;
  private ticking = false;

  constructor(
    private readonly repository: SchedulerRepository,
    private readonly scheduler: SchedulerService,
  ) {}

  onApplicationBootstrap(): void {
    const interval = this.pollInterval();
    this.timer = setInterval(() => void this.tick(), interval);
    this.timer.unref();
    setTimeout(() => void this.tick(), 2_000).unref();
    this.logger.log(`Scheduler clock ready (poll every ${interval}ms)`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const due = await this.repository.findDue(new Date());
      // findDue already returns priority DESC, nextRunAt ASC. Publish in that
      // exact order; concurrent publishing could invert equal-priority slots.
      for (const item of due) {
        try {
          await this.scheduler.run(item.workspaceId, item.investigation.createdBy, item.id);
        } catch (error) {
          const message = error instanceof Error ? error.message : "unknown error";
          this.logger.warn(`Scheduler ${item.id} gagal diantrikan: ${message}`);
          // A permanently stale row must not occupy one of the limited due
          // slots on every poll and starve other schedules. It remains active
          // and is retried after a short, visible backoff.
          await this.repository
            .deferAfterClockFailure(
              item.workspaceId,
              item.id,
              new Date(Date.now() + 60_000),
              message.slice(0, 500),
            )
            .catch((deferError: unknown) => {
              this.logger.warn(
                `Scheduler ${item.id} gagal dijadwalkan ulang: ${
                  deferError instanceof Error ? deferError.message : "unknown error"
                }`,
              );
            });
        }
      }
    } catch (error) {
      this.logger.warn(
        `Scheduler clock tick failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    } finally {
      this.ticking = false;
    }
  }

  private pollInterval(): number {
    const configured = Number(process.env.SCHEDULER_POLL_INTERVAL_MS ?? 5_000);
    return Number.isInteger(configured) && configured >= 1_000 ? configured : 5_000;
  }
}
