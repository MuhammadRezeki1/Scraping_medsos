import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import type {
  EngineRuntimeState,
  EngineRuntimeStatus,
  SourcePlatform,
} from "@sios/engine-contracts";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { EngineRepository } from "./engine.repository";

type RuntimePlatform = Extract<SourcePlatform, "instagram" | "tiktok" | "twitter" | "news">;

interface RuntimeGroup {
  composeFile: string;
  services: string[];
  primaryContainer: string;
  healthUrl: string;
}

const RUNTIME_GROUPS: Record<RuntimePlatform, RuntimeGroup> = {
  instagram: {
    composeFile: "infrastructure/docker-compose.instagram.local.yml",
    services: ["instagram-postgres", "instagram-redis", "instagram-engine"],
    primaryContainer: "sios-instagram-engine",
    healthUrl: "http://127.0.0.1:8100/api/v1/health",
  },
  tiktok: {
    composeFile: "infrastructure/docker-compose.social.local.yml",
    services: ["tiktok-backend", "tiktok-adapter"],
    primaryContainer: "sios-tiktok-adapter",
    healthUrl: "http://127.0.0.1:8601/health",
  },
  twitter: {
    composeFile: "infrastructure/docker-compose.social.local.yml",
    services: ["twitter-postgres", "twitter-redis", "twitter-engine"],
    primaryContainer: "sios-twitter-engine",
    healthUrl: "http://127.0.0.1:8001/",
  },
  news: {
    composeFile: "infrastructure/docker-compose.social.local.yml",
    services: ["news-engine"],
    primaryContainer: "sios-news-engine",
    healthUrl: "http://127.0.0.1:8700/health",
  },
};

function configuredNumber(name: string, fallback: number, minimum: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) ? Math.max(minimum, value) : fallback;
}

export function requiresExclusiveEngineCapacity(reason: string): boolean {
  return reason !== "session-update" && reason !== "session-clear";
}

@Injectable()
export class EngineRuntimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EngineRuntimeService.name);
  private readonly requested =
    process.env.ENGINE_RUNTIME_AUTOMATION?.toLowerCase() !== "false" &&
    process.env.NODE_ENV !== "test";
  private readonly projectRoot = this.requested ? this.resolveProjectRoot() : "";
  private readonly enabled = this.requested && Boolean(this.projectRoot);
  private readonly prewarmEnabled = process.env.ENGINE_RUNTIME_PREWARM?.toLowerCase() === "true";
  private readonly autoStopEnabled =
    process.env.ENGINE_RUNTIME_AUTO_STOP?.toLowerCase() !== "false";
  private readonly singlePlatformMode =
    process.env.ENGINE_RUNTIME_SINGLE_PLATFORM?.toLowerCase() !== "false";
  private readonly idleTimeoutMs = configuredNumber(
    "ENGINE_RUNTIME_IDLE_TIMEOUT_MS",
    120_000,
    30_000,
  );
  private readonly scanIntervalMs = configuredNumber(
    "ENGINE_RUNTIME_SCAN_INTERVAL_MS",
    15_000,
    5_000,
  );
  private readonly healthTimeoutMs = configuredNumber(
    "ENGINE_RUNTIME_START_TIMEOUT_MS",
    90_000,
    10_000,
  );
  private readonly staleJobMs = configuredNumber(
    "ENGINE_RUNTIME_STALE_JOB_MS",
    30 * 60_000,
    10 * 60_000,
  );
  private readonly states = new Map<RuntimePlatform, EngineRuntimeStatus>();
  private readonly idleDeadlines = new Map<RuntimePlatform, number>();
  private readonly busyCounts = new Map<RuntimePlatform, number>();
  private readonly platformTails = new Map<RuntimePlatform, Promise<void>>();
  private scanTimer?: NodeJS.Timeout;

  constructor(private readonly repository: EngineRepository) {
    if (this.requested && !this.enabled) {
      this.logger.warn(
        "Engine runtime automation requested but local Compose files are unavailable; using permanent engine services",
      );
    }
    for (const platform of Object.keys(RUNTIME_GROUPS) as RuntimePlatform[]) {
      this.states.set(platform, "stopped");
    }
  }

  onModuleInit(): void {
    if (!this.enabled) return;
    void this.initialize();
    if (this.autoStopEnabled) {
      this.scanTimer = setInterval(() => {
        void this.stopIdleEngines();
      }, this.scanIntervalMs);
      this.scanTimer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.scanTimer) clearInterval(this.scanTimer);
  }

  automationEnabled(): boolean {
    return this.enabled;
  }

  async statuses(): Promise<Partial<Record<SourcePlatform, EngineRuntimeState>>> {
    await this.refreshStatuses();
    return Object.fromEntries(
      (Object.keys(RUNTIME_GROUPS) as RuntimePlatform[]).map((platform) => [
        platform,
        this.state(platform),
      ]),
    ) as Partial<Record<SourcePlatform, EngineRuntimeState>>;
  }

  state(platform: string): EngineRuntimeState {
    const supported = this.platform(platform);
    return {
      platform: supported,
      status: this.states.get(supported) ?? "stopped",
      idleTimeoutSeconds: this.autoStopEnabled ? Math.round(this.idleTimeoutMs / 1_000) : 0,
    };
  }

  async start(platform: string, reason = "manual"): Promise<EngineRuntimeState> {
    const supported = this.platform(platform);
    if (!this.enabled) {
      return {
        ...this.state(supported),
        status: "unavailable",
        message: "Engine runtime automation is disabled",
      };
    }

    if (this.singlePlatformMode && requiresExclusiveEngineCapacity(reason)) {
      await this.prepareCapacity(supported);
    }
    return this.serialized(supported, async () => {
      await this.refreshStatuses();
      if (this.states.get(supported) === "running") {
        this.touch(supported);
        return this.state(supported);
      }

      // Compose files may be managed by another stack (for example the
      // production aggregate compose project) while runtime automation is
      // enabled in the API environment. Probe the configured engine endpoint
      // before `docker compose up`; otherwise a healthy adapter that already
      // owns the host port is mistaken for stopped and a duplicate container
      // fails with "port is already allocated".
      const group = RUNTIME_GROUPS[supported];
      if (await this.isHealthy(group.healthUrl)) {
        this.states.set(supported, "running");
        this.touch(supported);
        return this.state(supported);
      }

      this.states.set(supported, "starting");
      this.logger.log(`Starting ${supported} engine (${reason})`);
      try {
        await this.runDocker([
          "compose",
          "--env-file",
          resolve(this.projectRoot, ".env"),
          "-f",
          resolve(this.projectRoot, group.composeFile),
          "up",
          "-d",
          "--no-build",
          ...group.services,
        ]);
        await this.waitUntilHealthy(group.healthUrl);
        this.states.set(supported, "running");
        this.touch(supported);
        return this.state(supported);
      } catch (error) {
        this.states.set(supported, "error");
        const message = error instanceof Error ? error.message : "Docker engine start failed";
        this.logger.error(`Failed to start ${supported}: ${message}`);
        throw new ServiceUnavailableException(`Gagal menyalakan engine ${supported}: ${message}`);
      }
    });
  }

  async stop(platform: string, reason = "manual"): Promise<EngineRuntimeState> {
    const supported = this.platform(platform);
    if (!this.enabled) return this.state(supported);

    return this.serialized(supported, async () => {
      if ((this.busyCounts.get(supported) ?? 0) > 0) {
        return {
          ...this.state(supported),
          message: "Engine masih menjalankan scraping dan akan berhenti setelah idle",
        };
      }
      if (await this.hasActiveJobs(supported)) {
        this.touch(supported);
        return {
          ...this.state(supported),
          message: "Engine masih memiliki job aktif dan belum dapat dihentikan",
        };
      }

      await this.refreshStatuses();
      if (this.states.get(supported) !== "running") {
        this.states.set(supported, "stopped");
        return this.state(supported);
      }

      this.states.set(supported, "stopping");
      const group = RUNTIME_GROUPS[supported];
      this.logger.log(`Stopping ${supported} engine (${reason})`);
      try {
        await this.runDocker([
          "compose",
          "--env-file",
          resolve(this.projectRoot, ".env"),
          "-f",
          resolve(this.projectRoot, group.composeFile),
          "stop",
          ...group.services,
        ]);
        this.states.set(supported, "stopped");
        this.idleDeadlines.delete(supported);
        return this.state(supported);
      } catch (error) {
        this.states.set(supported, "error");
        const message = error instanceof Error ? error.message : "Docker engine stop failed";
        throw new ServiceUnavailableException(`Gagal menghentikan engine ${supported}: ${message}`);
      }
    });
  }

  async withEngine<T>(platform: string, reason: string, operation: () => Promise<T>): Promise<T> {
    const supported = this.platform(platform);
    await this.start(supported, reason);
    this.busyCounts.set(supported, (this.busyCounts.get(supported) ?? 0) + 1);
    try {
      return await operation();
    } finally {
      const remaining = Math.max(0, (this.busyCounts.get(supported) ?? 1) - 1);
      this.busyCounts.set(supported, remaining);
      this.touch(supported);
    }
  }

  private async stopIdleEngines(): Promise<void> {
    await this.refreshStatuses();
    const now = Date.now();
    for (const platform of Object.keys(RUNTIME_GROUPS) as RuntimePlatform[]) {
      if (this.states.get(platform) !== "running") continue;
      if ((this.busyCounts.get(platform) ?? 0) > 0) continue;
      const deadline = this.idleDeadlines.get(platform);
      if (!deadline) {
        this.touch(platform);
        continue;
      }
      if (deadline <= now) {
        await this.stop(platform, "idle-timeout").catch((error: unknown) => {
          this.logger.warn(
            error instanceof Error ? error.message : `Failed to stop idle ${platform}`,
          );
        });
      }
    }
  }

  private async initialize(): Promise<void> {
    await this.refreshStatuses();
    if (!this.prewarmEnabled) return;

    for (const platform of Object.keys(RUNTIME_GROUPS) as RuntimePlatform[]) {
      await this.start(platform, "application-startup").catch((error: unknown) => {
        this.logger.warn(
          error instanceof Error ? error.message : `Failed to prewarm ${platform} engine`,
        );
      });
    }
  }

  private async prepareCapacity(requested: RuntimePlatform): Promise<void> {
    await this.refreshStatuses();
    for (const platform of Object.keys(RUNTIME_GROUPS) as RuntimePlatform[]) {
      if (platform === requested || this.states.get(platform) !== "running") continue;
      if ((this.busyCounts.get(platform) ?? 0) > 0 || (await this.hasActiveJobs(platform))) {
        throw new ServiceUnavailableException(
          `Engine ${platform} masih aktif. Tunggu job selesai sebelum menyalakan ${requested}.`,
        );
      }
      await this.stop(platform, `switch-to-${requested}`);
    }
  }

  private async refreshStatuses(): Promise<void> {
    if (!this.enabled) return;
    try {
      const output = await this.runDocker(["ps", "--format", "{{.Names}}"]);
      const running = new Set(
        output
          .split(/\r?\n/)
          .map((name) => name.trim())
          .filter(Boolean),
      );
      for (const platform of Object.keys(RUNTIME_GROUPS) as RuntimePlatform[]) {
        const current = this.states.get(platform);
        if (current === "starting" || current === "stopping") continue;
        const isRunning = running.has(RUNTIME_GROUPS[platform].primaryContainer);
        this.states.set(platform, isRunning ? "running" : "stopped");
        if (isRunning && !this.idleDeadlines.has(platform)) this.touch(platform);
      }
    } catch {
      for (const platform of Object.keys(RUNTIME_GROUPS) as RuntimePlatform[]) {
        this.states.set(platform, "unavailable");
      }
    }
  }

  private async hasActiveJobs(platform: RuntimePlatform): Promise<boolean> {
    const updatedAfter = new Date(Date.now() - this.staleJobMs);
    return (await this.repository.countActiveJobs(platform, updatedAfter)) > 0;
  }

  private touch(platform: RuntimePlatform): void {
    this.idleDeadlines.set(platform, Date.now() + this.idleTimeoutMs);
  }

  private platform(platform: string): RuntimePlatform {
    if (platform in RUNTIME_GROUPS) return platform as RuntimePlatform;
    throw new ServiceUnavailableException(`Runtime engine ${platform} tidak didukung`);
  }

  private async serialized<T>(platform: RuntimePlatform, operation: () => Promise<T>): Promise<T> {
    const previous = this.platformTails.get(platform) ?? Promise.resolve();
    let release: () => void = () => {};
    const ownTurn = new Promise<void>((resolveTurn) => {
      release = resolveTurn;
    });
    const tail = previous.catch(() => undefined).then(() => ownTurn);
    this.platformTails.set(platform, tail);
    await previous.catch(() => undefined);
    try {
      return await operation();
    } finally {
      release();
      if (this.platformTails.get(platform) === tail) {
        this.platformTails.delete(platform);
      }
    }
  }

  private waitUntilHealthy(url: string): Promise<void> {
    const deadline = Date.now() + this.healthTimeoutMs;
    return new Promise((resolveHealthy, rejectHealthy) => {
      const check = async () => {
        try {
          const response = await fetch(url, { signal: AbortSignal.timeout(3_000) });
          if (response.status >= 200 && response.status < 500) {
            resolveHealthy();
            return;
          }
        } catch {
          // Engine can need several seconds for database migrations and browser setup.
        }
        if (Date.now() >= deadline) {
          rejectHealthy(new Error(`health check timeout untuk ${url}`));
          return;
        }
        setTimeout(() => void check(), 2_000);
      };
      void check();
    });
  }

  private async isHealthy(url: string): Promise<boolean> {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      return response.status >= 200 && response.status < 500;
    } catch {
      return false;
    }
  }

  private runDocker(args: string[]): Promise<string> {
    return new Promise((resolveCommand, rejectCommand) => {
      execFile(
        "docker",
        args,
        {
          cwd: this.projectRoot,
          windowsHide: true,
          timeout: this.healthTimeoutMs,
          maxBuffer: 2 * 1024 * 1024,
        },
        (error, stdout, stderr) => {
          if (error) {
            rejectCommand(new Error(stderr.trim() || error.message));
            return;
          }
          resolveCommand(stdout);
        },
      );
    });
  }

  private resolveProjectRoot(): string {
    const candidates = [
      process.env.ENGINE_RUNTIME_PROJECT_ROOT,
      process.cwd(),
      resolve(process.cwd(), "../.."),
      resolve(__dirname, "../../../../.."),
    ].filter((candidate): candidate is string => Boolean(candidate));
    const root = candidates.find((candidate) =>
      existsSync(resolve(candidate, "infrastructure/docker-compose.local.yml")),
    );
    return root ?? "";
  }
}
