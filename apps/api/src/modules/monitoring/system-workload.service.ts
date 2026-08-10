import {
  BadRequestException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from "@nestjs/common";
import { HealthStatus, JobStatus, SchedulerStatus, type Prisma } from "@prisma/client";
import os from "node:os";
import si from "systeminformation";
import { PrismaService } from "../../database/prisma.service";
import { AuditService } from "../audit/audit.service";
import { QueueInfrastructureService } from "../scheduler/queue-infrastructure.service";
import type { UpdateWorkloadPolicyDto } from "./dto/system-workload.dto";

const POLICY_KEY = "system-workload.queue-policy";
const PERIOD_MS = {
  "15m": 900_000,
  "1h": 3_600_000,
  "6h": 21_600_000,
  "24h": 86_400_000,
  "7d": 604_800_000,
} as const;
const QUICK_PROBE_TIMEOUT_MS = 5_000;
const HARDWARE_PROBE_TIMEOUT_MS = Math.max(
  5_000,
  Number(process.env.SYSTEM_METRICS_PROBE_TIMEOUT_MS ?? 15_000),
);

export interface WorkloadPolicy {
  paused: boolean;
  minWorkers: number;
  maxWorkers: number;
  concurrency: number;
  rateLimitPerMinute: number;
  timeoutSeconds: number;
  maxRetries: number;
  defaultPriority: number;
  cpuWarningPercent: number;
  memoryWarningPercent: number;
  storageWarningPercent: number;
  queueWarningDepth: number;
}

const DEFAULT_POLICY: WorkloadPolicy = {
  paused: false,
  minWorkers: 1,
  maxWorkers: 4,
  concurrency: 1,
  rateLimitPerMinute: 30,
  timeoutSeconds: 3600,
  maxRetries: 3,
  defaultPriority: 3,
  cpuWarningPercent: 85,
  memoryWarningPercent: 85,
  storageWarningPercent: 90,
  queueWarningDepth: 20,
};

@Injectable()
export class SystemWorkloadService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SystemWorkloadService.name);
  private timer?: NodeJS.Timeout;
  private collectionPromise: Promise<void> | null = null;
  private lastSnapshot: Record<string, unknown> = this.fallbackInfrastructure();
  private staticNode: Record<string, unknown> | null = null;
  private cachedGraphics: Awaited<ReturnType<typeof si.graphics>> | null = null;
  private graphicsObservedAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly queue: QueueInfrastructureService,
  ) {}

  onApplicationBootstrap(): void {
    const interval = Math.max(15_000, Number(process.env.SYSTEM_METRICS_INTERVAL_MS ?? 30_000));
    const initial = setTimeout(() => void this.collectAndStore(), 250);
    initial.unref();
    this.timer = setInterval(() => void this.collectAndStore(), interval);
    this.timer.unref();
    this.logger.log(`Real system metrics collector ready (${Math.round(interval / 1000)}s)`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async dashboard(workspaceId: string, period: keyof typeof PERIOD_MS = "1h") {
    const [policy, workload, history, services, schedulers, audits, queueAdapter] =
      await Promise.all([
        this.policy(workspaceId),
        this.workload(workspaceId, period),
        this.history(workspaceId, period),
        this.prisma.serviceStatus.findMany({
          where: { OR: [{ workspaceId: null }, { workspaceId }] },
          orderBy: { service: "asc" },
        }),
        this.prisma.scheduler.findMany({
          where: { workspaceId, deletedAt: null },
          select: {
            id: true,
            name: true,
            status: true,
            triggerType: true,
            cronExpression: true,
            intervalSeconds: true,
            nextRunAt: true,
            lastRunAt: true,
            maxRetries: true,
            retryDelaySeconds: true,
            histories: { orderBy: { createdAt: "desc" }, take: 3 },
          },
          orderBy: { name: "asc" },
        }),
        this.prisma.auditLog.findMany({
          where: { workspaceId, resource: "system-workload" },
          include: { user: { select: { name: true, email: true } } },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
        this.queue.status().catch((error: unknown) => ({
          adapter: "rabbitmq",
          connected: false,
          queue: process.env.RABBITMQ_SCHEDULER_QUEUE ?? "sios.scheduler.jobs",
          messageCount: null,
          consumerCount: null,
          error: error instanceof Error ? error.message : "RabbitMQ tidak tersedia",
        })),
      ]);
    const infrastructure = this.lastSnapshot;
    const alerts = this.buildAlerts(infrastructure, workload, services, policy, queueAdapter);
    return {
      generatedAt: new Date().toISOString(),
      period,
      infrastructure,
      application: {
        api: {
          pid: process.pid,
          uptimeSeconds: Math.round(process.uptime()),
          nodeVersion: process.version,
          environment: process.env.NODE_ENV ?? "development",
          memoryBytes: process.memoryUsage(),
        },
        services,
        database: workload.database,
      },
      workload: { ...workload, queueAdapter, policy },
      history,
      schedulers,
      alerts,
      recommendations: this.recommendations(infrastructure, workload, alerts, policy),
      auditTrail: audits,
      adapters: [
        { type: "system", name: "systeminformation", connected: true },
        { type: "queue", name: "RabbitMQ", connected: queueAdapter.connected },
        {
          type: "database",
          name: "PostgreSQL/Prisma",
          connected: workload.database.status === "healthy",
        },
      ],
    };
  }

  async updatePolicy(workspaceId: string, userId: string, input: UpdateWorkloadPolicyDto) {
    if (!input.confirm)
      throw new BadRequestException("Konfirmasi wajib untuk mengubah konfigurasi workload");
    const current = await this.policy(workspaceId);
    const next: WorkloadPolicy = { ...current, ...this.definedPolicy(input) };
    if (next.minWorkers > next.maxWorkers) {
      throw new BadRequestException("Minimum worker tidak boleh melebihi maksimum worker");
    }
    if (next.concurrency > next.maxWorkers * 8) {
      throw new BadRequestException("Concurrency melewati batas aman kapasitas maksimum worker");
    }
    await this.savePolicy(workspaceId, next);
    await this.queue.applyConcurrency(next.concurrency);
    await this.audit.record({
      workspaceId,
      userId,
      action: "system-workload.policy.update",
      resource: "system-workload",
      metadata: { before: { ...current }, after: { ...next } } as Prisma.InputJsonValue,
    });
    return {
      policy: next,
      applied: { concurrency: true, pauseResume: true, rateLimit: true },
      desiredState: { minWorkers: next.minWorkers, maxWorkers: next.maxWorkers },
      restartRequired:
        current.minWorkers !== next.minWorkers || current.maxWorkers !== next.maxWorkers,
      message:
        "Konfigurasi tervalidasi dan dicatat. Skala proses worker diterapkan oleh orkestrator saat tersedia.",
    };
  }

  async setPaused(workspaceId: string, userId: string, paused: boolean, confirm: boolean) {
    if (!confirm) throw new BadRequestException("Konfirmasi wajib untuk pause/resume queue");
    const current = await this.policy(workspaceId);
    const next = { ...current, paused };
    await this.savePolicy(workspaceId, next);
    await this.audit.record({
      workspaceId,
      userId,
      action: paused ? "system-workload.queue.pause" : "system-workload.queue.resume",
      resource: "system-workload",
      metadata: { queue: process.env.RABBITMQ_SCHEDULER_QUEUE ?? "sios.scheduler.jobs", paused },
    });
    return {
      paused,
      message: paused ? "Queue dijeda; job aktif tetap diselesaikan." : "Queue dilanjutkan.",
    };
  }

  async policy(workspaceId: string): Promise<WorkloadPolicy> {
    const setting = await this.prisma.systemSetting.findUnique({
      where: { workspaceId_key: { workspaceId, key: POLICY_KEY } },
      select: { value: true },
    });
    const value = this.record(setting?.value);
    return {
      ...DEFAULT_POLICY,
      ...Object.fromEntries(Object.entries(value).filter(([key]) => key in DEFAULT_POLICY)),
    } as WorkloadPolicy;
  }

  private async savePolicy(workspaceId: string, policy: WorkloadPolicy) {
    await this.prisma.systemSetting.upsert({
      where: { workspaceId_key: { workspaceId, key: POLICY_KEY } },
      create: { workspaceId, key: POLICY_KEY, value: policy as unknown as Prisma.InputJsonValue },
      update: { value: policy as unknown as Prisma.InputJsonValue },
    });
  }

  private definedPolicy(input: UpdateWorkloadPolicyDto): Partial<WorkloadPolicy> {
    const entries = Object.entries(input).filter(
      ([key, value]) => key !== "confirm" && value !== undefined,
    );
    return Object.fromEntries(entries) as Partial<WorkloadPolicy>;
  }

  private collectAndStore(): Promise<void> {
    if (this.collectionPromise) return this.collectionPromise;
    this.collectionPromise = this.performCollection().finally(() => {
      this.collectionPromise = null;
    });
    return this.collectionPromise;
  }

  private async performCollection(): Promise<void> {
    try {
      const snapshot = await this.readInfrastructure();
      this.lastSnapshot = snapshot;
      const node = this.record(snapshot.node);
      const cpu = this.record(snapshot.cpu);
      const memory = this.record(snapshot.memory);
      const storage = this.record(snapshot.storage);
      const network = this.record(snapshot.network);
      const gpu = this.record(snapshot.gpu);
      const labels = { nodeId: String(node.id ?? os.hostname()), application: "sios-api" };
      const metrics = [
        ["cpu.utilization", cpu.utilizationPercent, "percent"],
        ["memory.utilization", memory.utilizationPercent, "percent"],
        ["memory.used", memory.usedBytes, "bytes"],
        ["storage.utilization", storage.utilizationPercent, "percent"],
        ["storage.used", storage.usedBytes, "bytes"],
        ["network.rx", network.rxBytesPerSecond, "bytes_per_second"],
        ["network.tx", network.txBytesPerSecond, "bytes_per_second"],
        ["gpu.utilization", gpu.utilizationPercent, "percent"],
      ].filter(
        (item): item is [string, number, string] =>
          typeof item[1] === "number" && Number.isFinite(item[1]),
      );
      if (metrics.length > 0) {
        await this.prisma.systemMetric.createMany({
          data: metrics.map(([name, value, unit]) => ({
            source: `node:${labels.nodeId}`,
            name,
            value,
            unit,
            labels,
          })),
        });
      }
      if (Math.random() < 0.01) {
        await this.prisma.systemMetric.deleteMany({
          where: { createdAt: { lt: new Date(Date.now() - PERIOD_MS["7d"]) } },
        });
      }
    } catch (error) {
      this.logger.warn(
        `Pengambilan metrik sistem gagal: ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }

  private async readInfrastructure(): Promise<Record<string, unknown>> {
    if (!this.staticNode) {
      const [cpuInfo, osInfo] = await Promise.all([
        this.withTimeout(si.cpu(), QUICK_PROBE_TIMEOUT_MS, null),
        this.withTimeout(si.osInfo(), QUICK_PROBE_TIMEOUT_MS, null),
      ]);
      const fallbackCpu = os.cpus()[0];
      this.staticNode = {
        id: os.hostname(),
        hostname: os.hostname(),
        platform: osInfo?.platform ?? os.platform(),
        distro: osInfo?.distro ?? os.type(),
        release: osInfo?.release ?? os.release(),
        arch: osInfo?.arch ?? os.arch(),
        virtualization: osInfo?.hypervizor ?? null,
        cpuModel: cpuInfo
          ? `${cpuInfo.manufacturer} ${cpuInfo.brand}`.trim()
          : (fallbackCpu?.model ?? "unknown"),
        physicalCores: cpuInfo?.physicalCores ?? os.cpus().length,
        logicalCores: cpuInfo?.cores ?? os.cpus().length,
        cpuSpeedGhz: cpuInfo?.speed ?? (fallbackCpu ? this.round(fallbackCpu.speed / 1000) : null),
      };
    }
    const shouldRefreshGraphics =
      !this.cachedGraphics || Date.now() - this.graphicsObservedAt >= 300_000;
    const [load, memory, disks, networks, graphics] = await Promise.all([
      this.withTimeout(si.currentLoad(), QUICK_PROBE_TIMEOUT_MS, null),
      this.withTimeout(si.mem(), QUICK_PROBE_TIMEOUT_MS, null),
      this.withTimeout(si.fsSize(), HARDWARE_PROBE_TIMEOUT_MS, null),
      this.withTimeout(si.networkStats(), QUICK_PROBE_TIMEOUT_MS, null),
      shouldRefreshGraphics
        ? this.withTimeout(si.graphics(), HARDWARE_PROBE_TIMEOUT_MS, this.cachedGraphics)
        : Promise.resolve(this.cachedGraphics),
    ]);
    if (graphics && shouldRefreshGraphics) {
      this.cachedGraphics = graphics;
      this.graphicsObservedAt = Date.now();
    }
    const fallback = this.lastSnapshot;
    const validDisks = (disks ?? []).filter((disk) => disk.size > 0);
    const diskSize = validDisks.reduce((sum, disk) => sum + disk.size, 0);
    const diskUsed = validDisks.reduce((sum, disk) => sum + disk.used, 0);
    const activeNetworks = (networks ?? []).filter(
      (item) => item.operstate === "up" || item.rx_sec > 0 || item.tx_sec > 0,
    );
    const controllers = (graphics ?? this.cachedGraphics)?.controllers ?? [];
    const gpuValues = controllers
      .map((item) => item.utilizationGpu)
      .filter((value): value is number => typeof value === "number" && value >= 0);
    const totalMemory = memory?.total ?? os.totalmem();
    const usedMemory = memory ? memory.active || memory.used : os.totalmem() - os.freemem();
    return {
      node: {
        ...this.staticNode,
        uptimeSeconds: Math.round(os.uptime()),
        observedAt: new Date().toISOString(),
      },
      cpu: load
        ? {
            utilizationPercent: this.round(load.currentLoad),
            perCore: load.cpus.map((core, index) => ({
              core: index,
              utilizationPercent: this.round(core.load),
            })),
          }
        : fallback.cpu,
      memory: {
        totalBytes: totalMemory,
        usedBytes: usedMemory,
        availableBytes: memory?.available ?? os.freemem(),
        utilizationPercent: this.percent(usedMemory, totalMemory),
      },
      storage:
        validDisks.length > 0
          ? {
              totalBytes: diskSize,
              usedBytes: diskUsed,
              availableBytes: Math.max(0, diskSize - diskUsed),
              utilizationPercent: this.percent(diskUsed, diskSize),
              volumes: validDisks.map((disk) => ({
                fs: disk.fs,
                mount: disk.mount,
                type: disk.type,
                sizeBytes: disk.size,
                usedBytes: disk.used,
                utilizationPercent: this.round(disk.use),
              })),
            }
          : fallback.storage,
      network:
        activeNetworks.length > 0
          ? {
              rxBytesPerSecond: Math.round(
                activeNetworks.reduce((sum, item) => sum + Math.max(0, item.rx_sec), 0),
              ),
              txBytesPerSecond: Math.round(
                activeNetworks.reduce((sum, item) => sum + Math.max(0, item.tx_sec), 0),
              ),
              interfaces: activeNetworks.map((item) => ({
                interface: item.iface,
                rxBytesPerSecond: Math.round(Math.max(0, item.rx_sec)),
                txBytesPerSecond: Math.round(Math.max(0, item.tx_sec)),
              })),
            }
          : fallback.network,
      gpu: {
        available: controllers.length > 0,
        utilizationPercent:
          gpuValues.length > 0
            ? this.round(gpuValues.reduce((sum, value) => sum + value, 0) / gpuValues.length)
            : null,
        devices: controllers.map((item) => ({
          model: item.model,
          vendor: item.vendor,
          utilizationPercent: item.utilizationGpu ?? null,
          memoryUsedMb: item.memoryUsed ?? null,
          memoryTotalMb: item.memoryTotal ?? null,
        })),
      },
      containers: {
        available: false,
        message: "Adapter container belum terdaftar pada deployment ini.",
      },
    };
  }

  private fallbackInfrastructure(): Record<string, unknown> {
    const cpus = os.cpus();
    const totalMemory = os.totalmem();
    const usedMemory = totalMemory - os.freemem();
    return {
      node: {
        id: os.hostname(),
        hostname: os.hostname(),
        platform: os.platform(),
        distro: os.type(),
        release: os.release(),
        arch: os.arch(),
        virtualization: null,
        cpuModel: cpus[0]?.model ?? "unknown",
        physicalCores: cpus.length,
        logicalCores: cpus.length,
        cpuSpeedGhz: cpus[0] ? this.round(cpus[0].speed / 1000) : null,
        uptimeSeconds: Math.round(os.uptime()),
        observedAt: new Date().toISOString(),
      },
      cpu: {
        utilizationPercent: 0,
        perCore: cpus.map((_, core) => ({ core, utilizationPercent: 0 })),
      },
      memory: {
        totalBytes: totalMemory,
        usedBytes: usedMemory,
        availableBytes: os.freemem(),
        utilizationPercent: this.percent(usedMemory, totalMemory),
      },
      storage: {
        totalBytes: 0,
        usedBytes: 0,
        availableBytes: 0,
        utilizationPercent: 0,
        volumes: [],
      },
      network: { rxBytesPerSecond: 0, txBytesPerSecond: 0, interfaces: [] },
      gpu: { available: false, utilizationPercent: null, devices: [] },
      containers: {
        available: false,
        message: "Adapter container belum terdaftar pada deployment ini.",
      },
    };
  }

  private withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(fallback), timeoutMs);
      timer.unref();
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        () => {
          clearTimeout(timer);
          resolve(fallback);
        },
      );
    });
  }

  private async workload(workspaceId: string, period: keyof typeof PERIOD_MS) {
    const since = new Date(Date.now() - PERIOD_MS[period]);
    const databaseStarted = Date.now();
    await this.prisma.$queryRaw`SELECT 1`;
    const databaseLatencyMs = Date.now() - databaseStarted;
    const [engineJobs, executions, queueItems, workers, schedules] = await Promise.all([
      this.prisma.engineJob.findMany({
        where: { workspaceId, createdAt: { gte: since } },
        select: {
          id: true,
          status: true,
          createdAt: true,
          startedAt: true,
          finishedAt: true,
          errorMessage: true,
          engine: { select: { name: true, platform: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 500,
      }),
      this.prisma.schedulerExecution.findMany({
        where: { workspaceId, createdAt: { gte: since } },
        select: {
          id: true,
          status: true,
          createdAt: true,
          startedAt: true,
          finishedAt: true,
          durationMs: true,
          attempt: true,
          errorMessage: true,
          scheduler: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 500,
      }),
      this.prisma.schedulerQueue.findMany({
        where: { workspaceId, createdAt: { gte: since } },
        select: {
          id: true,
          status: true,
          priority: true,
          createdAt: true,
          updatedAt: true,
          availableAt: true,
          scheduler: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 500,
      }),
      this.prisma.workerHeartbeat.findMany({
        where: { OR: [{ workspaceId }, { workspaceId: null }] },
        orderBy: { lastSeenAt: "desc" },
        take: 100,
      }),
      this.prisma.scheduler.groupBy({
        by: ["status"],
        where: { workspaceId, deletedAt: null },
        _count: true,
      }),
    ]);
    const jobs = [
      ...engineJobs.map((job) => ({
        id: job.id,
        kind: "engine",
        name: job.engine.name,
        service: job.engine.platform,
        status: this.displayJobStatus(job.status, job.errorMessage),
        createdAt: job.createdAt,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        durationMs:
          job.startedAt && job.finishedAt
            ? job.finishedAt.getTime() - job.startedAt.getTime()
            : null,
        errorMessage: job.errorMessage,
      })),
      ...executions.map((job) => ({
        id: job.id,
        kind: "scheduler",
        name: job.scheduler.name,
        service: "scheduler",
        status: this.displayJobStatus(job.status, job.errorMessage),
        createdAt: job.createdAt,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        durationMs: job.durationMs,
        errorMessage: job.errorMessage,
      })),
    ].sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
    const completed = jobs.filter((job) => job.status === "Completed");
    const failed = jobs.filter((job) => job.status === "Failed" || job.status === "Timeout");
    const durations = completed
      .map((job) => job.durationMs)
      .filter((value): value is number => typeof value === "number");
    const waits = jobs
      .map((job) => (job.startedAt ? job.startedAt.getTime() - job.createdAt.getTime() : null))
      .filter((value): value is number => typeof value === "number" && value >= 0);
    const hours = Math.max(PERIOD_MS[period] / 3_600_000, 0.25);
    return {
      database: { status: "healthy", latencyMs: databaseLatencyMs },
      summary: {
        total: jobs.length,
        queued: jobs.filter((job) => job.status === "Queued").length,
        running: jobs.filter((job) => job.status === "Running").length,
        completed: completed.length,
        failed: failed.length,
        retrying: jobs.filter((job) => job.status === "Retrying").length,
        cancelled: jobs.filter((job) => job.status === "Cancelled").length,
        paused: schedules.find((item) => item.status === SchedulerStatus.PAUSED)?._count ?? 0,
        scheduled: schedules.find((item) => item.status === SchedulerStatus.SCHEDULED)?._count ?? 0,
        timeout: jobs.filter((job) => job.status === "Timeout").length,
      },
      performance: {
        queueLength: queueItems.filter((item) => item.status === JobStatus.QUEUED).length,
        averageWaitMs: this.average(waits),
        throughputPerHour: this.round(completed.length / hours),
        averageDurationMs: this.average(durations),
        successRatePercent: this.percent(completed.length, completed.length + failed.length),
        errorRatePercent: this.percent(failed.length, completed.length + failed.length),
      },
      jobs: jobs.slice(0, 100),
      queues: Object.values(
        queueItems.reduce<
          Record<
            string,
            {
              name: string;
              queued: number;
              running: number;
              completed: number;
              failed: number;
              oldestQueuedAt: Date | null;
            }
          >
        >((result, item) => {
          const key = item.scheduler.name;
          const current = result[key] ?? {
            name: key,
            queued: 0,
            running: 0,
            completed: 0,
            failed: 0,
            oldestQueuedAt: null,
          };
          if (item.status === JobStatus.QUEUED) {
            current.queued += 1;
            if (!current.oldestQueuedAt || item.createdAt < current.oldestQueuedAt)
              current.oldestQueuedAt = item.createdAt;
          } else if (item.status === JobStatus.RUNNING) current.running += 1;
          else if (item.status === JobStatus.COMPLETED) current.completed += 1;
          else if (item.status === JobStatus.FAILED) current.failed += 1;
          result[key] = current;
          return result;
        }, {}),
      ),
      workers: workers.map((worker) => ({
        ...worker,
        healthy: Date.now() - worker.lastSeenAt.getTime() < 90_000,
      })),
    };
  }

  private async history(workspaceId: string, period: keyof typeof PERIOD_MS) {
    const metrics = await this.prisma.systemMetric.findMany({
      where: {
        OR: [{ workspaceId: null }, { workspaceId }],
        createdAt: { gte: new Date(Date.now() - PERIOD_MS[period]) },
        name: {
          in: [
            "cpu.utilization",
            "memory.utilization",
            "storage.utilization",
            "network.rx",
            "network.tx",
            "gpu.utilization",
          ],
        },
      },
      select: { name: true, value: true, unit: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take: 5000,
    });
    const bucketMs = Math.max(15_000, Math.ceil(PERIOD_MS[period] / 120));
    const buckets = new Map<number, Record<string, number | string>>();
    for (const metric of metrics) {
      const timestamp = Math.floor(metric.createdAt.getTime() / bucketMs) * bucketMs;
      const bucket = buckets.get(timestamp) ?? { timestamp: new Date(timestamp).toISOString() };
      bucket[metric.name] = metric.value;
      buckets.set(timestamp, bucket);
    }
    return [...buckets.values()];
  }

  private buildAlerts(
    infrastructure: Record<string, unknown>,
    workload: {
      performance: { queueLength: number; errorRatePercent: number };
      workers: Array<{ workerId: string; healthy: boolean }>;
    },
    services: Array<{ service: string; status: HealthStatus; lastHeartbeat: Date | null }>,
    policy: WorkloadPolicy,
    queue: { messageCount?: number | null },
  ) {
    const alerts: Array<{ severity: "warning" | "critical"; source: string; message: string }> = [];
    const checks: Array<[string, number | undefined, number]> = [
      ["CPU", Number(this.record(infrastructure.cpu).utilizationPercent), policy.cpuWarningPercent],
      [
        "RAM",
        Number(this.record(infrastructure.memory).utilizationPercent),
        policy.memoryWarningPercent,
      ],
      [
        "Storage",
        Number(this.record(infrastructure.storage).utilizationPercent),
        policy.storageWarningPercent,
      ],
    ];
    for (const [source, value, threshold] of checks) {
      if (typeof value === "number" && Number.isFinite(value) && value >= threshold) {
        alerts.push({
          severity: value >= 95 ? "critical" : "warning",
          source,
          message: `${source} ${value.toFixed(1)}% melewati batas ${threshold}%`,
        });
      }
    }
    if ((queue.messageCount ?? workload.performance.queueLength) >= policy.queueWarningDepth)
      alerts.push({
        severity: "warning",
        source: "Queue",
        message: `Antrean menumpuk: ${queue.messageCount ?? workload.performance.queueLength} job`,
      });
    for (const service of services)
      if (service.status === HealthStatus.UNHEALTHY || service.status === HealthStatus.OFFLINE)
        alerts.push({
          severity: "critical",
          source: service.service,
          message: `Service ${service.status.toLowerCase()}`,
        });
    const staleWorkers = workload.workers.filter((worker) => !worker.healthy);
    if (staleWorkers.length > 0) {
      alerts.push({
        severity: "critical",
        source: "Worker registry",
        message: `${staleWorkers.length} worker tidak mengirim heartbeat dalam 90 detik`,
      });
    }
    return alerts;
  }

  private recommendations(
    infrastructure: Record<string, unknown>,
    workload: { performance: { queueLength: number; errorRatePercent: number } },
    alerts: unknown[],
    policy: WorkloadPolicy,
  ): string[] {
    const result: string[] = [];
    const cpu = Number(this.record(infrastructure.cpu).utilizationPercent ?? 0);
    const memory = Number(this.record(infrastructure.memory).utilizationPercent ?? 0);
    if (workload.performance.queueLength > 0 && cpu < 65 && memory < 75)
      result.push(
        `Masih ada headroom resource; concurrency dapat dinaikkan bertahap dari ${policy.concurrency} setelah uji beban.`,
      );
    if (cpu >= policy.cpuWarningPercent)
      result.push(
        "CPU menjadi kandidat bottleneck; tahan penambahan concurrency dan periksa job berdurasi tinggi.",
      );
    if (memory >= policy.memoryWarningPercent)
      result.push(
        "RAM mendekati batas; kurangi concurrency atau tambah kapasitas sebelum menambah worker.",
      );
    if (workload.performance.errorRatePercent >= 10)
      result.push("Error rate tinggi; prioritaskan perbaikan failure berulang sebelum scale-out.");
    if (alerts.length === 0)
      result.push(
        "Kapasitas saat ini stabil pada snapshot dan periode yang dipilih; lanjutkan pemantauan tren.",
      );
    return result;
  }

  private displayJobStatus(status: JobStatus, error: string | null): string {
    if (status === JobStatus.FAILED && /timeout|timed out/i.test(error ?? "")) return "Timeout";
    return (
      {
        CREATED: "Scheduled",
        QUEUED: "Queued",
        RUNNING: "Running",
        PARTIAL_SUCCESS: "Completed",
        COMPLETED: "Completed",
        FAILED: "Failed",
        CANCELLED: "Cancelled",
        RETRYING: "Retrying",
      } as Record<JobStatus, string>
    )[status];
  }

  private average(values: number[]): number {
    return values.length
      ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
      : 0;
  }
  private percent(value: number, total: number): number {
    return total > 0 ? this.round((value / total) * 100) : 0;
  }
  private round(value: number): number {
    return Math.round(value * 10) / 10;
  }
  private record(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}
