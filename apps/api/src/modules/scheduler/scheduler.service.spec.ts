import { JobStatus, QueuePriority, SchedulerStatus, SchedulerTriggerType } from "@prisma/client";
import { SchedulerService } from "./scheduler.service";

describe("SchedulerService", () => {
  it("creates a fresh execution for every due slot after the previous execution is finished", async () => {
    const scheduler = {
      id: "scheduler-1",
      workspaceId: "workspace-1",
      investigationId: "investigation-1",
      name: "Pantauan harian",
      status: SchedulerStatus.SCHEDULED,
      triggerType: SchedulerTriggerType.CRON,
      cronExpression: "0 1 * * *",
      intervalSeconds: null,
      priority: QueuePriority.NORMAL,
      maxRetries: 1,
      retryDelaySeconds: 30,
      configuration: {
        type: "engine_actor_group",
        searchType: "keyword",
        query: "prabowo",
        queries: ["prabowo"],
        lookbackDays: 7,
        context: "Analisis harian",
        includeTopComments: true,
        commentLimits: { instagram: 50 },
        scheduleTimes: [
          { hour: 1, minute: 0 },
          { hour: 2, minute: 0 },
        ],
        tasks: [
          {
            type: "engine_actor",
            platform: "instagram",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "prabowo", max_posts: 5 },
            timezone: "Asia/Jakarta",
          },
        ],
        timezone: "Asia/Jakarta",
      },
    };
    const repository = {
      findById: jest.fn(async () => scheduler),
      findActiveExecution: jest.fn(async () => null),
      enqueue: jest
        .fn()
        .mockResolvedValueOnce({
          execution: { id: "execution-1", status: JobStatus.QUEUED },
          queue: { id: "queue-1", status: JobStatus.QUEUED },
        })
        .mockResolvedValueOnce({
          execution: { id: "execution-2", status: JobStatus.QUEUED },
          queue: { id: "queue-2", status: JobStatus.QUEUED },
        }),
      markDispatched: jest.fn(async () => undefined),
      markDispatchFailed: jest.fn(async () => undefined),
    };
    const queueInfrastructure = {
      withLock: jest.fn(async (_key: string, operation: () => Promise<unknown>) => operation()),
      publish: jest.fn(async (message: unknown, priority: number) => {
        void message;
        void priority;
      }),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const service = new SchedulerService(
      repository as never,
      queueInfrastructure as never,
      audit as never,
      {} as never,
    );

    const first = await service.run("workspace-1", "user-1", "scheduler-1");
    const second = await service.run("workspace-1", "user-1", "scheduler-1");

    expect(first.execution.id).toBe("execution-1");
    expect(second.execution.id).toBe("execution-2");
    expect(repository.findActiveExecution).toHaveBeenCalledTimes(2);
    expect(repository.enqueue).toHaveBeenCalledTimes(2);
    expect(queueInfrastructure.publish).toHaveBeenCalledTimes(2);
    expect(queueInfrastructure.publish.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ executionId: "execution-1", queueId: "queue-1" }),
    );
    expect(queueInfrastructure.publish.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({ executionId: "execution-2", queueId: "queue-2" }),
    );
  });

  it("queues different schedulers independently when their schedule times are different", async () => {
    const schedulerFor = (id: string, hour: number) => ({
      id,
      workspaceId: "workspace-1",
      investigationId: "investigation-1",
      name: `Pantauan ${hour}`,
      status: SchedulerStatus.SCHEDULED,
      triggerType: SchedulerTriggerType.CRON,
      cronExpression: `0 ${hour} * * *`,
      intervalSeconds: null,
      priority: QueuePriority.NORMAL,
      maxRetries: 1,
      retryDelaySeconds: 30,
      configuration: {
        type: "engine_actor_group",
        searchType: "keyword",
        query: "prabowo",
        queries: ["prabowo"],
        lookbackDays: 7,
        context: "Analisis harian",
        includeTopComments: true,
        commentLimits: { instagram: 50 },
        scheduleTimes: [{ hour, minute: 0 }],
        tasks: [
          {
            type: "engine_actor",
            platform: "instagram",
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "prabowo", max_posts: 5 },
            timezone: "Asia/Jakarta",
          },
        ],
        timezone: "Asia/Jakarta",
      },
    });
    const repository = {
      findById: jest.fn(async (_workspaceId: string, id: string) =>
        schedulerFor(id, id === "scheduler-1" ? 1 : 2),
      ),
      findActiveExecution: jest.fn(async () => null),
      enqueue: jest.fn(async (_workspaceId: string, id: string) => ({
        execution: { id: `execution-${id}`, status: JobStatus.QUEUED },
        queue: { id: `queue-${id}`, status: JobStatus.QUEUED },
      })),
      markDispatched: jest.fn(async () => undefined),
      markDispatchFailed: jest.fn(async () => undefined),
    };
    const lockKeys: string[] = [];
    const queueInfrastructure = {
      withLock: jest.fn(async (key: string, operation: () => Promise<unknown>) => {
        lockKeys.push(key);
        return operation();
      }),
      publish: jest.fn(async (message: unknown, priority: number) => {
        void message;
        void priority;
      }),
    };
    const service = new SchedulerService(
      repository as never,
      queueInfrastructure as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    await Promise.all([
      service.run("workspace-1", "user-1", "scheduler-1"),
      service.run("workspace-1", "user-1", "scheduler-2"),
    ]);

    expect(new Set(lockKeys)).toEqual(
      new Set(["sios:scheduler:workspace-1:scheduler-1", "sios:scheduler:workspace-1:scheduler-2"]),
    );
    expect(repository.enqueue).toHaveBeenCalledTimes(2);
    expect(queueInfrastructure.publish).toHaveBeenCalledTimes(2);
  });

  it("stops an active execution before deleting its scheduler", async () => {
    const scheduler = {
      id: "scheduler-1",
      workspaceId: "workspace-1",
      investigationId: "investigation-1",
      name: "Pantauan aktif",
    };
    const activeExecution = {
      id: "execution-1",
      startedAt: new Date(),
      createdAt: new Date(),
      engineJobs: [],
    };
    const repository = {
      findById: jest.fn(async () => scheduler),
      findActiveExecution: jest.fn(async () => activeExecution),
      cancelActiveExecution: jest.fn(async () => undefined),
      softDelete: jest.fn(async () => ({ ...scheduler, status: SchedulerStatus.CANCELLED })),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      audit as never,
      { cancel: jest.fn(async () => undefined) } as never,
    );

    await service.remove("workspace-1", "user-1", "scheduler-1");

    expect(repository.cancelActiveExecution).toHaveBeenCalledWith(
      "workspace-1",
      "scheduler-1",
      "execution-1",
      expect.any(Number),
      SchedulerStatus.SCHEDULED,
      null,
    );
    expect(repository.softDelete).toHaveBeenCalledWith("workspace-1", "scheduler-1");
    expect(repository.cancelActiveExecution.mock.invocationCallOrder[0]).toBeLessThan(
      repository.softDelete.mock.invocationCallOrder[0]!,
    );
  });

  it("clears a stale running scheduler when no active execution remains", async () => {
    const repository = {
      findById: jest.fn(async () => ({
        id: "scheduler-1",
        workspaceId: "workspace-1",
        status: SchedulerStatus.RUNNING,
      })),
      findActiveExecution: jest.fn(async () => null),
      resetStaleActiveStatus: jest.fn(async () => true),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      audit as never,
      {} as never,
    );

    await expect(service.stop("workspace-1", "user-1", "scheduler-1")).resolves.toEqual({
      stopped: true,
      cancelledJobs: 0,
      staleStateRecovered: true,
    });
    expect(repository.resetStaleActiveStatus).toHaveBeenCalledWith(
      "workspace-1",
      "scheduler-1",
      null,
    );
    expect(audit.record).toHaveBeenCalled();
  });

  it("caps scheduler execution detail records to the configured per-query limit", async () => {
    const posts = Array.from({ length: 25 }, (_, index) => ({
      post_id: `post-${index}`,
      caption: `Post prabowo ${index}`,
      url: `https://example.test/post-${index}`,
    }));
    const repository = {
      findById: jest.fn(async () => ({
        id: "scheduler-1",
        workspaceId: "workspace-1",
      })),
      executionDetail: jest.fn(async () => ({
        id: "execution-1",
        status: JobStatus.COMPLETED,
        attempt: 1,
        startedAt: new Date("2026-07-28T06:00:00.000Z"),
        finishedAt: new Date("2026-07-28T06:01:00.000Z"),
        durationMs: 60_000,
        errorMessage: null,
        createdAt: new Date("2026-07-28T06:00:00.000Z"),
        engineJobs: [
          {
            id: "job-1",
            externalJobId: "external-1",
            status: JobStatus.COMPLETED,
            target: "prabowo",
            input: {
              actor: "keyword_search",
              params: { keyword: "prabowo", max_posts: 20 },
            },
            output: {
              result: { posts },
              records: 25,
              retrievedAt: "2026-07-28T06:01:00.000Z",
            },
            errorMessage: null,
            engine: { platform: "instagram", name: "Instagram Engine" },
            updatedAt: new Date("2026-07-28T06:01:00.000Z"),
          },
        ],
      })),
      dailyReportForExecution: jest.fn(async () => null),
    };
    const service = new SchedulerService(
      repository as never,
      {} as never,
      { record: jest.fn(async () => undefined) } as never,
      {} as never,
    );

    const detail = await service.executionDetail("workspace-1", "scheduler-1", "execution-1");

    expect(detail.jobs[0]?.records).toBe(20);
    expect((detail.jobs[0]?.result as { posts: unknown[] }).posts).toHaveLength(20);
  });
});
