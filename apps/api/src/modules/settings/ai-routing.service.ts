import {
  BadGatewayException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";

const SETTING_KEY = "ai-routing-profiles-v1";
const ENVIRONMENT_ROUTE_ID = "environment";

interface ComboHealth {
  status: "unknown" | "healthy" | "failed";
  checkedAt?: string;
  latencyMs?: number;
  message?: string;
}

interface StoredAiRoute {
  id: string;
  name: string;
  baseUrl: string;
  combo: string;
  availableCombos?: string[];
  comboHealth?: Record<string, ComboHealth>;
  enabled: boolean;
  priority: number;
  encryptedApiKey?: string;
  iv?: string;
  authTag?: string;
  managedBy?: "environment" | "database";
  createdAt: string;
  updatedAt: string;
  lastTestAt?: string;
  lastTestStatus?: "healthy" | "failed";
  lastTestMessage?: string;
  lastDiscoveryAt?: string;
  quotaStatus?: "unknown" | "available" | "rate_limited" | "exhausted" | "auth_failed";
  quotaMessage?: string;
  quotaCheckedAt?: string;
  retryAfter?: string;
}

export interface AiRouteInput {
  name: string;
  baseUrl: string;
  combo?: string;
  apiKey?: string;
  enabled?: boolean;
  priority?: number;
}

export interface AiProviderCandidate {
  id: string;
  routeId?: string;
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

@Injectable()
export class AiRoutingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiRoutingService.name);
  private automaticCheckTimer?: ReturnType<typeof setInterval>;
  private preflightInFlight?: Promise<void>;
  private lastPreflightAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    const intervalMs = this.envTimeoutMs(
      "AI_ROUTER_AUTO_CHECK_INTERVAL_MS",
      24 * 60 * 60_000,
      7 * 24 * 60 * 60_000,
    );
    this.automaticCheckTimer = setInterval(() => {
      void this.testEnabledRoutesAutomatically();
    }, intervalMs);
    this.automaticCheckTimer.unref();
  }

  onModuleDestroy() {
    if (this.automaticCheckTimer) clearInterval(this.automaticCheckTimer);
  }

  async list() {
    return (await this.withEnvironmentRoute()).map((item) => this.publicRoute(item));
  }

  async create(input: AiRouteInput) {
    if (!input.apiKey?.trim()) {
      throw new ServiceUnavailableException("API key 9Router wajib diisi");
    }
    const routes = await this.stored();
    const now = new Date().toISOString();
    const secret = this.encrypt(input.apiKey.trim());
    const route: StoredAiRoute = {
      id: randomUUID(),
      name: this.cleanName(input.name),
      baseUrl: this.cleanBaseUrl(input.baseUrl),
      combo: input.combo?.trim() ? this.cleanCombo(input.combo) : "",
      availableCombos: [],
      enabled: false,
      priority: this.priority(input.priority),
      quotaStatus: "unknown",
      managedBy: "database",
      ...secret,
      createdAt: now,
      updatedAt: now,
    };
    await this.save([...routes, route]);
    return this.discover(route.id, input.enabled ?? false);
  }

  async update(id: string, input: Partial<AiRouteInput>) {
    const routes = await this.withEnvironmentRoute();
    const index = routes.findIndex((item) => item.id === id);
    if (index < 0) throw new NotFoundException("Konfigurasi 9Router tidak ditemukan");
    const current = routes[index]!;
    const environmentManaged = current.managedBy === "environment";
    if (
      environmentManaged &&
      (input.name !== undefined || input.baseUrl !== undefined || input.apiKey !== undefined)
    ) {
      throw new ServiceUnavailableException(
        "Nama, endpoint, dan API key route environment dikelola oleh konfigurasi VPS",
      );
    }
    const updated: StoredAiRoute = {
      ...current,
      ...(input.name !== undefined ? { name: this.cleanName(input.name) } : {}),
      ...(input.baseUrl !== undefined ? { baseUrl: this.cleanBaseUrl(input.baseUrl) } : {}),
      ...(input.combo !== undefined ? { combo: this.cleanCombo(input.combo) } : {}),
      ...(input.priority !== undefined ? { priority: this.priority(input.priority) } : {}),
      updatedAt: new Date().toISOString(),
    };
    if (
      input.combo !== undefined &&
      current.availableCombos?.length &&
      !current.availableCombos.includes(updated.combo)
    ) {
      throw new ServiceUnavailableException("Combo tidak tersedia pada API key 9Router ini");
    }
    if (input.combo !== undefined && updated.combo !== current.combo) {
      updated.enabled = false;
      delete updated.lastTestStatus;
      updated.lastTestMessage = "Model berubah dan harus diuji sebelum dapat diaktifkan.";
    }
    if (input.enabled !== undefined) {
      if (input.enabled && !updated.combo) {
        throw new ServiceUnavailableException(
          "Pilih combo yang tersedia sebelum mengaktifkan rute",
        );
      }
      if (
        input.enabled &&
        (updated.quotaStatus === "exhausted" || updated.quotaStatus === "auth_failed")
      ) {
        throw new ServiceUnavailableException(
          updated.quotaStatus === "exhausted"
            ? "Combo tidak dapat diaktifkan karena kuota habis"
            : "Combo tidak dapat diaktifkan karena API key/otorisasi ditolak. Simpan API key yang valid lalu uji ulang.",
        );
      }
      if (
        input.enabled &&
        updated.comboHealth?.[updated.combo]?.status !== "healthy" &&
        updated.lastTestStatus !== "healthy"
      ) {
        throw new ServiceUnavailableException(
          "Combo harus lulus uji inferensi sebelum dapat diaktifkan",
        );
      }
      updated.enabled = input.enabled;
    }
    if (input.apiKey?.trim()) Object.assign(updated, this.encrypt(input.apiKey.trim()));
    if (input.enabled === true) {
      for (const route of routes) route.enabled = false;
    }
    routes[index] = updated;
    await this.save(routes);
    return this.publicRoute(updated);
  }

  async remove(id: string) {
    if (id === ENVIRONMENT_ROUTE_ID) {
      throw new ServiceUnavailableException("Route environment tidak dapat dihapus");
    }
    const routes = await this.stored();
    if (!routes.some((item) => item.id === id)) {
      throw new NotFoundException("Konfigurasi 9Router tidak ditemukan");
    }
    await this.save(routes.filter((item) => item.id !== id));
    return { deleted: true };
  }

  async test(id: string) {
    const routes = await this.withEnvironmentRoute();
    const index = routes.findIndex((item) => item.id === id);
    if (index < 0) throw new NotFoundException("Konfigurasi 9Router tidak ditemukan");
    const route = routes[index]!;
    const wasEnabled = route.enabled;
    const testedAt = new Date().toISOString();
    try {
      const apiKey = this.apiKey(route);
      const combos = await this.fetchCombosForRoute(route, apiKey);
      route.availableCombos = combos;
      this.reconcileComboHealth(route, combos);
      route.lastDiscoveryAt = testedAt;
      if (!route.combo || !combos.includes(route.combo)) {
        route.enabled = false;
        route.lastTestAt = testedAt;
        route.lastTestStatus = "failed";
        route.lastTestMessage = route.combo
          ? `Combo ${route.combo} tidak ditemukan. Pilih salah satu combo yang tersedia.`
          : "API key valid. Pilih combo sebelum mengaktifkan rute.";
        await this.save(routes);
        return this.publicRoute(route);
      }
      const latencyMs = await this.verifyCombo(route.baseUrl, apiKey, route.combo);
      this.setComboHealth(
        route,
        route.combo,
        "healthy",
        testedAt,
        latencyMs,
        "Inferensi JSON valid",
      );
      route.quotaStatus = "available";
      route.quotaMessage = "Permintaan AI terakhir berhasil";
      route.quotaCheckedAt = testedAt;
      delete route.retryAfter;
      route.lastTestAt = testedAt;
      route.lastTestStatus = "healthy";
      route.lastTestMessage = `Endpoint dan inferensi AI berhasil; combo ${route.combo} aktif`;
      route.updatedAt = testedAt;
      await this.save(routes);
      return this.publicRoute(route);
    } catch (error) {
      route.lastTestAt = testedAt;
      route.lastTestStatus = "failed";
      const failureMessage = this.safeErrorMessage(error);
      const classified = this.applyProviderFailureState(
        route,
        this.statusFromError(error),
        failureMessage,
        testedAt,
      );
      if (!classified || route.quotaStatus === "rate_limited") {
        route.lastTestMessage = failureMessage;
      }
      if (!classified || route.quotaStatus === "rate_limited") {
        // A timeout, 5xx, or temporary rate limit must not permanently remove
        // an otherwise configured route. Runtime requests and the daily probe
        // will reconnect automatically; only auth/quota failures disable it.
        route.enabled = wasEnabled;
      }
      if (route.combo) {
        this.setComboHealth(route, route.combo, "failed", testedAt, undefined, failureMessage);
      }
      route.updatedAt = testedAt;
      await this.save(routes);
      throw new BadGatewayException(`9Router tidak dapat dihubungi: ${route.lastTestMessage}`);
    }
  }

  async discover(id: string, activateSelected?: boolean) {
    const routes = await this.withEnvironmentRoute();
    const index = routes.findIndex((item) => item.id === id);
    if (index < 0) throw new NotFoundException("Konfigurasi 9Router tidak ditemukan");
    const route = routes[index]!;
    const checkedAt = new Date().toISOString();
    try {
      const combos = await this.fetchCombosForRoute(route, this.apiKey(route));
      route.availableCombos = combos;
      this.reconcileComboHealth(route, combos);
      route.lastDiscoveryAt = checkedAt;
      route.lastTestAt = checkedAt;
      if (route.combo && combos.includes(route.combo)) {
        const selectedHealthy = route.comboHealth?.[route.combo]?.status === "healthy";
        route.enabled = selectedHealthy ? (activateSelected ?? route.enabled) : false;
        route.lastTestMessage = `${combos.length} combo/model ditemukan; uji ${route.combo} sebelum mengaktifkannya`;
      } else {
        route.combo = "";
        route.enabled = false;
        delete route.lastTestStatus;
        route.lastTestMessage = `${combos.length} combo/model ditemukan. Pilih satu untuk mengaktifkan rute.`;
      }
      route.updatedAt = checkedAt;
      await this.save(routes);
      return this.publicRoute(route);
    } catch (error) {
      route.lastDiscoveryAt = checkedAt;
      route.lastTestAt = checkedAt;
      route.lastTestStatus = "failed";
      const failureMessage = this.safeErrorMessage(error);
      const classified = this.applyProviderFailureState(
        route,
        this.statusFromError(error),
        failureMessage,
        checkedAt,
      );
      if (!classified || route.quotaStatus === "rate_limited") {
        route.lastTestMessage = failureMessage;
      }
      route.updatedAt = checkedAt;
      await this.save(routes);
      return this.publicRoute(route);
    }
  }

  async activate(id: string, combo: string) {
    const routes = await this.withEnvironmentRoute();
    const index = routes.findIndex((item) => item.id === id);
    if (index < 0) throw new NotFoundException("Konfigurasi 9Router tidak ditemukan");
    const route = routes[index]!;
    const selected = this.cleanCombo(combo);
    const testedAt = new Date().toISOString();
    route.enabled = false;
    route.combo = selected;
    try {
      const apiKey = this.apiKey(route);
      const combos = await this.fetchCombosForRoute(route, apiKey);
      route.availableCombos = combos;
      route.lastDiscoveryAt = testedAt;
      this.reconcileComboHealth(route, combos);
      if (!combos.includes(selected)) {
        throw new Error(`Combo ${selected} tidak ditemukan pada provider`);
      }
      const latencyMs = await this.verifyCombo(route.baseUrl, apiKey, selected);
      // A 9Router combo already owns the LLM fallback chain. Keep exactly one
      // O.M.E.G.A route active so reports cannot silently jump to a direct
      // model or a second route outside the combo selected by the operator.
      for (const candidate of routes) candidate.enabled = candidate.id === route.id;
      route.enabled = true;
      route.lastTestAt = testedAt;
      route.lastTestStatus = "healthy";
      route.lastTestMessage = `Inferensi JSON berhasil; ${selected} sekarang aktif`;
      route.quotaStatus = "available";
      route.quotaMessage = "Permintaan AI terakhir berhasil";
      route.quotaCheckedAt = testedAt;
      delete route.retryAfter;
      this.setComboHealth(route, selected, "healthy", testedAt, latencyMs, "Inferensi JSON valid");
      route.updatedAt = testedAt;
      await this.save(routes);
      return this.publicRoute(route);
    } catch (error) {
      const failureMessage = this.safeErrorMessage(error);
      route.lastTestAt = testedAt;
      route.lastTestStatus = "failed";
      route.lastTestMessage = failureMessage;
      this.applyProviderFailureState(route, this.statusFromError(error), failureMessage, testedAt);
      this.setComboHealth(route, selected, "failed", testedAt, undefined, failureMessage);
      route.updatedAt = testedAt;
      await this.save(routes);
      throw new BadGatewayException(`Combo ${selected} gagal diuji: ${failureMessage}`);
    }
  }

  async testAll(id: string, activateWhenHealthy = false) {
    const routes = await this.withEnvironmentRoute();
    const index = routes.findIndex((item) => item.id === id);
    if (index < 0) throw new NotFoundException("Konfigurasi 9Router tidak ditemukan");
    const route = routes[index]!;
    const wasEnabled = route.enabled;
    const checkedAt = new Date().toISOString();
    try {
      const apiKey = this.apiKey(route);
      const combos = await this.fetchCombosForRoute(route, apiKey);
      route.availableCombos = combos;
      route.lastDiscoveryAt = checkedAt;
      this.reconcileComboHealth(route, combos);
      const results: Array<{
        combo: string;
        status: "healthy" | "failed";
        latencyMs?: number;
        message: string;
      }> = [];
      // 9Router can reject simultaneous probes as high-frequency traffic.
      // Test sequentially so the health check itself does not create an outage.
      for (const item of combos) {
        try {
          const latencyMs = await this.verifyCombo(route.baseUrl, apiKey, item);
          results.push({
            combo: item,
            status: "healthy",
            latencyMs,
            message: "Inferensi JSON valid",
          });
        } catch (error) {
          results.push({
            combo: item,
            status: "failed",
            message: this.safeErrorMessage(error),
          });
        }
      }
      for (const result of results) {
        this.setComboHealth(
          route,
          result.combo,
          result.status,
          checkedAt,
          result.latencyMs,
          result.message,
        );
      }
      const healthyCount = results.filter((item) => item.status === "healthy").length;
      const selectedResult = results.find((item) => item.combo === route.combo);
      const selectedBeforeTest = route.combo;
      const selectedHealthy = selectedResult?.status === "healthy" ? selectedResult : undefined;
      const chosen = selectedHealthy ?? results.find((item) => item.status === "healthy");
      route.lastTestAt = checkedAt;
      route.lastTestStatus = chosen ? "healthy" : "failed";
      route.enabled = Boolean(chosen) && (wasEnabled || activateWhenHealthy);
      if (chosen) {
        if (route.enabled) {
          for (const candidate of routes) candidate.enabled = candidate.id === route.id;
        }
        route.combo = chosen.combo;
        route.quotaStatus = "available";
        route.quotaMessage = "Sedikitnya satu combo siap menerima permintaan AI.";
        route.quotaCheckedAt = checkedAt;
        delete route.retryAfter;
      }
      const routeFallback =
        !chosen && wasEnabled ? this.enableBestHealthyRoute(routes, route.id) : undefined;
      route.lastTestMessage = chosen
        ? `${healthyCount} dari ${results.length} combo lulus; ${
            selectedBeforeTest && selectedBeforeTest !== chosen.combo
              ? `rolling dari ${selectedBeforeTest} ke ${chosen.combo}`
              : `${chosen.combo} dipertahankan sebagai combo utama`
          }`
        : `0 dari ${results.length} combo lulus uji inferensi JSON${
            routeFallback ? `; koneksi dialihkan ke ${routeFallback.name}` : ""
          }`;
      route.updatedAt = checkedAt;
      await this.save(routes);
      return this.publicRoute(route);
    } catch (error) {
      route.enabled = false;
      route.lastTestAt = checkedAt;
      route.lastTestStatus = "failed";
      route.lastTestMessage = this.safeErrorMessage(error);
      route.updatedAt = checkedAt;
      await this.save(routes);
      throw new BadGatewayException(`Daftar combo tidak dapat diuji: ${route.lastTestMessage}`);
    }
  }

  async recordProviderSuccess(id: string, combo?: string) {
    await this.updateRuntimeState(id, (route, now) => {
      const testedCombo = combo || route.combo;
      const previousCombo = route.combo;
      if (combo && combo !== route.combo && (route.availableCombos ?? []).includes(combo)) {
        route.combo = combo;
        route.enabled = true;
      }
      route.quotaStatus = "available";
      route.quotaMessage = "Permintaan AI terakhir berhasil";
      route.quotaCheckedAt = now;
      delete route.retryAfter;
      route.lastTestAt = now;
      route.lastTestStatus = "healthy";
      route.lastTestMessage =
        previousCombo !== route.combo
          ? `Rolling otomatis dari ${previousCombo} ke ${route.combo}; inferensi laporan berhasil`
          : `Inferensi laporan berhasil melalui ${testedCombo}`;
      if (testedCombo) {
        this.setComboHealth(
          route,
          testedCombo,
          "healthy",
          now,
          undefined,
          "Inferensi laporan berhasil",
        );
      }
    });
  }

  async recordProviderFailure(
    id: string,
    status: number | undefined,
    message: string,
    combo?: string,
  ) {
    await this.updateRuntimeState(id, (route, now, routes) => {
      const testedCombo = combo || route.combo;
      const failureMessage = this.safeErrorMessage(message);
      if (combo && testedCombo) {
        this.setComboHealth(route, testedCombo, "failed", now, undefined, failureMessage);

        const fallback = this.healthyFallbackCombo(route, testedCombo);
        if (fallback) {
          if (testedCombo === route.combo) route.combo = fallback;
          route.enabled = true;
          route.quotaStatus = "available";
          route.quotaMessage = `Combo ${testedCombo} bermasalah; rolling otomatis ke ${fallback}.`;
          route.quotaCheckedAt = now;
          route.lastTestAt = now;
          route.lastTestStatus = "healthy";
          route.lastTestMessage = route.quotaMessage;
          delete route.retryAfter;
          return;
        }

        const kind = this.providerFailureKind(status, message);
        if (status === 403 || kind === "exhausted") {
          route.enabled = false;
          const routeFallback = this.enableBestHealthyRoute(routes, route.id);
          route.quotaStatus = "unknown";
          route.quotaMessage =
            status === 403
              ? `Combo ${testedCombo} ditolak provider dan belum ada combo sehat cadangan.${routeFallback ? ` Koneksi dialihkan ke ${routeFallback.name}.` : ""}`
              : `Kuota/token combo ${testedCombo} habis dan belum ada combo sehat cadangan.${routeFallback ? ` Koneksi dialihkan ke ${routeFallback.name}.` : ""}`;
          route.quotaCheckedAt = now;
          route.lastTestAt = now;
          route.lastTestStatus = "failed";
          route.lastTestMessage = route.quotaMessage;
          delete route.retryAfter;
          return;
        }

        if (kind === "rate_limited") {
          route.enabled = true;
          route.quotaStatus = "rate_limited";
          route.quotaMessage = `Combo ${testedCombo} terkena rate limit; akan dicoba kembali otomatis.`;
          route.quotaCheckedAt = now;
          route.retryAfter = new Date(Date.now() + 5 * 60_000).toISOString();
        }
        route.lastTestAt = now;
        route.lastTestStatus = "failed";
        route.lastTestMessage = failureMessage;
        return;
      }

      if (status === 403 && testedCombo) {
        this.setComboHealth(route, testedCombo, "failed", now, undefined, failureMessage);
        route.enabled = false;
        route.quotaStatus = "unknown";
        route.quotaMessage = `API key valid untuk daftar model, tetapi tidak berhak memakai combo ${testedCombo}.`;
        route.quotaCheckedAt = now;
        route.lastTestAt = now;
        route.lastTestStatus = "failed";
        route.lastTestMessage = route.quotaMessage;
        delete route.retryAfter;
        return;
      }

      const classified = this.applyProviderFailureState(route, status, message, now);
      const routeFailureMessage = classified ? (route.quotaMessage ?? message) : failureMessage;
      if (!combo || combo === route.combo || classified) {
        route.lastTestAt = now;
        route.lastTestStatus = "failed";
        route.lastTestMessage = routeFailureMessage;
      }
      if (testedCombo) {
        this.setComboHealth(route, testedCombo, "failed", now, undefined, routeFailureMessage);
      }
    });
  }

  async candidates(): Promise<AiProviderCandidate[]> {
    if (process.env.NODE_ENV !== "test") await this.preflightEnabledRoutes();
    const routes = await this.withEnvironmentRoute();
    let routeStateChanged = false;
    let decryptionFailure = false;
    const configuredRoutes = routes
      .filter(
        (item) =>
          item.enabled &&
          Boolean(item.combo) &&
          item.quotaStatus !== "exhausted" &&
          item.quotaStatus !== "auth_failed" &&
          !(
            item.quotaStatus === "rate_limited" &&
            item.retryAfter &&
            Date.parse(item.retryAfter) > Date.now()
          ),
      )
      .sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt));
    const configured = configuredRoutes.slice(0, 1).flatMap((item): AiProviderCandidate[] => {
      try {
        const apiKey = this.apiKey(item);
        const healthyBackups = (item.availableCombos ?? []).filter(
          (combo) => combo !== item.combo && item.comboHealth?.[combo]?.status === "healthy",
        );
        const selectedFailed = item.comboHealth?.[item.combo]?.status === "failed";
        const candidateCombos = [
          ...(!selectedFailed || healthyBackups.length === 0 ? [item.combo] : []),
          ...healthyBackups,
        ];
        return candidateCombos.map((combo): AiProviderCandidate => ({
          // The circuit breaker must follow the selected combo, not only the
          // route. Switching a degraded route to a new/existing combo then
          // receives a fresh circuit immediately instead of inheriting the
          // previous combo's cooldown.
          id: `${item.id}::${combo}`,
          routeId: item.id,
          name: `${item.name} / ${combo}`,
          baseUrl: item.baseUrl,
          model: combo,
          apiKey,
        }));
      } catch {
        // A changed VPS encryption secret must not turn every AI-backed API
        // request into HTTP 500. Disable only the unreadable route and allow
        // the explicitly configured environment provider to keep reports live.
        const now = new Date().toISOString();
        item.enabled = false;
        item.lastTestAt = now;
        item.lastTestStatus = "failed";
        item.lastTestMessage =
          "API key tersimpan tidak dapat didekripsi. Samakan AI_ROUTER_ENCRYPTION_KEY atau simpan ulang API key.";
        item.updatedAt = now;
        routeStateChanged = true;
        decryptionFailure = true;
        return [];
      }
    });
    if (routeStateChanged) await this.save(routes).catch(() => undefined);
    if (configured.length > 0 || !decryptionFailure) return configured;
    const environment = routes.find((item) => item.id === ENVIRONMENT_ROUTE_ID);
    return environment?.enabled && environment.combo
      ? [
          {
            id: `${environment.id}::${environment.combo}`,
            routeId: environment.id,
            name: environment.name,
            baseUrl: environment.baseUrl,
            model: environment.combo,
            apiKey: this.apiKey(environment),
          },
        ]
      : [];
  }

  private async stored(): Promise<StoredAiRoute[]> {
    const setting = await this.prisma.applicationSetting.findUnique({
      where: { key: SETTING_KEY },
    });
    return Array.isArray(setting?.value) ? (setting.value as unknown as StoredAiRoute[]) : [];
  }

  private async preflightEnabledRoutes(): Promise<void> {
    const intervalMs = this.envTimeoutMs(
      "AI_ROUTER_PREFLIGHT_INTERVAL_MS",
      15 * 60_000,
      24 * 60 * 60_000,
    );
    if (Date.now() - this.lastPreflightAt < intervalMs) return;
    if (this.preflightInFlight) return this.preflightInFlight;
    this.preflightInFlight = this.refreshEnabledRouteDiscovery().finally(() => {
      this.lastPreflightAt = Date.now();
      delete this.preflightInFlight;
    });
    return this.preflightInFlight;
  }

  private async refreshEnabledRouteDiscovery(): Promise<void> {
    const routes = await this.withEnvironmentRoute();
    const enabled = routes.filter((route) => route.enabled && Boolean(route.combo));
    if (enabled.length === 0) return;
    const checkedAt = new Date().toISOString();
    let changed = false;
    for (const route of enabled) {
      try {
        const combos = await this.fetchCombosForRoute(route, this.apiKey(route));
        route.availableCombos = combos;
        this.reconcileComboHealth(route, combos);
        route.lastDiscoveryAt = checkedAt;
        route.updatedAt = checkedAt;
        changed = true;
        if (!combos.includes(route.combo)) {
          route.enabled = false;
          route.lastTestStatus = "failed";
          route.lastTestAt = checkedAt;
          route.lastTestMessage = `Combo ${route.combo} tidak lagi tersedia pada provider.`;
        }
      } catch (error) {
        const message = this.safeErrorMessage(error);
        const classified = this.applyProviderFailureState(
          route,
          this.statusFromError(error),
          message,
          checkedAt,
        );
        route.lastDiscoveryAt = checkedAt;
        route.updatedAt = checkedAt;
        if (!classified || route.quotaStatus === "rate_limited") {
          route.lastTestMessage = `Preflight otomatis gagal sementara; route tetap aktif dan akan dicoba ulang. ${message}`;
        }
        changed = true;
      }
    }
    if (changed) await this.save(routes);
  }

  private async testEnabledRoutesAutomatically(): Promise<void> {
    const routes = await this.withEnvironmentRoute().catch(() => []);
    const enabled = routes
      .filter((item) => item.enabled && Boolean(item.combo))
      .sort((left, right) => right.priority - left.priority);
    for (const route of enabled) {
      try {
        await this.test(route.id);
      } catch (error) {
        this.logger.warn(
          `Pemeriksaan otomatis route ${route.name} gagal: ${this.safeErrorMessage(error)}`,
        );
      }
    }

    // A database route with a deliberately higher priority is the preferred
    // combo pool. Probe all of its combos while it is offline; as soon as one
    // becomes healthy it replaces the direct/environment safety route.
    const activePriority = enabled[0]?.priority ?? 0;
    const preferredDatabaseRoute = routes
      .filter(
        (item) =>
          item.managedBy !== "environment" &&
          !item.enabled &&
          item.priority > activePriority &&
          (item.availableCombos?.length ?? 0) > 0,
      )
      .sort((left, right) => right.priority - left.priority)[0];
    if (preferredDatabaseRoute) {
      try {
        await this.testAll(preferredDatabaseRoute.id, true);
      } catch (error) {
        this.logger.warn(
          `Pemulihan otomatis route ${preferredDatabaseRoute.name} gagal: ${this.safeErrorMessage(error)}`,
        );
      }
    }
  }

  private async withEnvironmentRoute(): Promise<StoredAiRoute[]> {
    const routes = await this.stored();
    const apiKey = process.env.AI_API_KEY?.trim();
    const existing = routes.find((item) => item.id === ENVIRONMENT_ROUTE_ID);
    if (!apiKey) return routes;
    const baseUrl = (process.env.AI_API_BASE_URL ?? "https://9router.netkrida.cloud/v1").replace(
      /\/+$/,
      "",
    );
    if (existing) {
      existing.name = "Provider VPS (environment)";
      existing.baseUrl = baseUrl;
      existing.managedBy = "environment";
      // Runtime success updates can persist the environment route without a
      // discovery snapshot. Keep the selected env combo visible and
      // selectable in AI Routing until the next explicit sync.
      if (existing.combo && (!existing.availableCombos || existing.availableCombos.length === 0)) {
        existing.availableCombos = [existing.combo];
      }
      if (existing.combo && existing.lastTestStatus === "healthy") {
        existing.comboHealth ??= {};
        existing.comboHealth[existing.combo] ??= {
          status: "healthy",
          ...(existing.lastTestAt ? { checkedAt: existing.lastTestAt } : {}),
          message: existing.lastTestMessage ?? "Inferensi laporan berhasil",
        };
      }
      return routes;
    }
    const now = new Date().toISOString();
    const combo = process.env.AI_PREFERRED_MODEL?.trim() || process.env.AI_MODEL?.trim() || "";
    return [
      {
        id: ENVIRONMENT_ROUTE_ID,
        name: "Provider VPS (environment)",
        baseUrl,
        combo,
        availableCombos: [],
        comboHealth: {},
        enabled: Boolean(combo),
        priority: 50,
        managedBy: "environment",
        quotaStatus: "unknown",
        createdAt: now,
        updatedAt: now,
      },
      ...routes,
    ];
  }

  private async save(routes: StoredAiRoute[]) {
    await this.prisma.applicationSetting.upsert({
      where: { key: SETTING_KEY },
      create: {
        key: SETTING_KEY,
        value: routes as unknown as Prisma.InputJsonValue,
        isSecret: true,
      },
      update: { value: routes as unknown as Prisma.InputJsonValue, isSecret: true },
    });
  }

  private publicRoute(item: StoredAiRoute) {
    return {
      id: item.id,
      name: item.name,
      baseUrl: item.baseUrl,
      combo: item.combo,
      availableCombos: item.availableCombos ?? [],
      comboHealth: (item.availableCombos ?? []).map((combo) => ({
        combo,
        status: item.comboHealth?.[combo]?.status ?? "unknown",
        checkedAt: item.comboHealth?.[combo]?.checkedAt ?? null,
        latencyMs: item.comboHealth?.[combo]?.latencyMs ?? null,
        message: item.comboHealth?.[combo]?.message ?? null,
      })),
      enabled: item.enabled,
      priority: item.priority,
      managedBy: item.managedBy ?? "database",
      deletable: item.id !== ENVIRONMENT_ROUTE_ID,
      apiKeyConfigured:
        item.id === ENVIRONMENT_ROUTE_ID
          ? Boolean(process.env.AI_API_KEY?.trim())
          : Boolean(item.encryptedApiKey),
      maskedApiKey: "************",
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      lastTestAt: item.lastTestAt ?? null,
      lastTestStatus: item.lastTestStatus ?? null,
      lastTestMessage: item.lastTestMessage ?? null,
      lastDiscoveryAt: item.lastDiscoveryAt ?? null,
      quotaStatus: item.quotaStatus ?? "unknown",
      quotaMessage: item.quotaMessage ?? null,
      quotaCheckedAt: item.quotaCheckedAt ?? null,
      retryAfter: item.retryAfter ?? null,
    };
  }

  private encrypt(apiKey: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.encryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
    return {
      encryptedApiKey: encrypted.toString("base64"),
      iv: iv.toString("base64"),
      authTag: cipher.getAuthTag().toString("base64"),
    };
  }

  private decrypt(route: StoredAiRoute) {
    if (!route.encryptedApiKey || !route.iv || !route.authTag) {
      throw new ServiceUnavailableException("API key tersimpan tidak tersedia");
    }
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.encryptionKey(),
      Buffer.from(route.iv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(route.authTag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(route.encryptedApiKey, "base64")),
      decipher.final(),
    ]).toString("utf8");
  }

  private apiKey(route: StoredAiRoute) {
    if (route.id === ENVIRONMENT_ROUTE_ID) {
      const apiKey = process.env.AI_API_KEY?.trim();
      if (!apiKey) throw new ServiceUnavailableException("AI_API_KEY belum dikonfigurasi di VPS");
      return apiKey;
    }
    return this.decrypt(route);
  }

  private encryptionKey() {
    const secret =
      process.env.AI_ROUTER_ENCRYPTION_KEY?.trim() ||
      process.env.INSTAGRAM_APP_ENCRYPTION_KEY?.trim();
    if (!secret)
      throw new ServiceUnavailableException("AI_ROUTER_ENCRYPTION_KEY belum dikonfigurasi");
    return createHash("sha256").update(secret).digest();
  }

  private cleanName(value: string) {
    const name = value.trim();
    if (name.length < 2 || name.length > 80)
      throw new ServiceUnavailableException("Nama konfigurasi tidak valid");
    return name;
  }

  private cleanCombo(value: string) {
    const combo = value.trim();
    if (!/^[a-zA-Z0-9._:/-]{1,120}$/.test(combo)) {
      throw new ServiceUnavailableException("Nama combo mengandung karakter yang tidak diizinkan");
    }
    return combo;
  }

  private cleanBaseUrl(value: string) {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
      throw new ServiceUnavailableException("Base URL 9Router wajib memakai HTTPS");
    }
    const allowedHosts = (
      process.env.AI_ROUTER_ALLOWED_HOSTS ?? "9router.netkrida.cloud,localhost,127.0.0.1"
    )
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean);
    if (!allowedHosts.includes(url.hostname.toLowerCase())) {
      throw new ServiceUnavailableException("Host 9Router tidak termasuk allowlist");
    }
    return url.toString().replace(/\/+$/, "");
  }

  private priority(value?: number) {
    return Math.max(1, Math.min(100, Math.trunc(value ?? 50)));
  }

  private envTimeoutMs(name: string, fallbackMs: number, maxMs: number): number {
    const configured = Number(process.env[name] ?? fallbackMs);
    if (!Number.isFinite(configured)) return fallbackMs;
    return Math.min(maxMs, Math.max(1_000, Math.trunc(configured)));
  }

  private fetchCombosForRoute(route: StoredAiRoute, apiKey: string): Promise<string[]> {
    return this.fetchCombos(route.baseUrl, apiKey, (route.managedBy ?? "database") === "database");
  }

  private async fetchCombos(
    baseUrl: string,
    apiKey: string,
    combosOnly = false,
  ): Promise<string[]> {
    const response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(
        this.envTimeoutMs("AI_ROUTER_MODELS_TIMEOUT_MS", 45_000, 120_000),
      ),
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 160);
      throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
    }
    const payload = (await response.json()) as {
      data?: Array<{ id?: unknown; owned_by?: unknown }>;
      combos?: Array<{ id?: unknown; name?: unknown } | string>;
    };
    const comboModels = Array.isArray(payload.data)
      ? payload.data.filter((item) => String(item.owned_by ?? "").toLowerCase() === "combo")
      : [];
    const values = [
      ...(Array.isArray(payload.combos)
        ? payload.combos.map((item) =>
            typeof item === "string" ? item : String(item.id ?? item.name ?? ""),
          )
        : []),
      // Prefer operator-defined 9Router combos. If an older gateway omits the
      // owned_by metadata, retain the OpenAI-compatible all-model fallback.
      ...(combosOnly && comboModels.length > 0
        ? comboModels.map((item) => String(item.id ?? ""))
        : Array.isArray(payload.data)
          ? payload.data.map((item) => String(item.id ?? ""))
          : []),
    ]
      .map((value) => value.trim())
      .filter((value) => /^[a-zA-Z0-9._:/-]{1,120}$/.test(value));
    const combos = [...new Set(values)].sort((left, right) => left.localeCompare(right));
    if (combos.length === 0) throw new Error("API key valid tetapi tidak menyediakan combo/model");
    return combos;
  }

  private async verifyCombo(baseUrl: string, apiKey: string, combo: string): Promise<number> {
    const startedAt = Date.now();
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        stream: false,
        model: combo,
        temperature: 0,
        // 9Router combos can spend a small internal reasoning budget before
        // emitting visible text. Eight tokens produced HTTP 200 with an empty
        // message and incorrectly marked a valid route as failed.
        max_tokens: 1_000,
        reasoning_effort: "low",
        messages: [
          {
            role: "user",
            content: 'Balas hanya JSON valid tanpa markdown: {"status":"OK"}',
          },
        ],
      }),
      signal: AbortSignal.timeout(
        this.envTimeoutMs("AI_ROUTER_VERIFY_TIMEOUT_MS", 150_000, 180_000),
      ),
    });
    const raw = await response.text();
    if (!response.ok) {
      throw new Error(`Uji inferensi gagal (HTTP ${response.status}): ${raw.slice(0, 120)}`);
    }
    try {
      const payload = JSON.parse(raw) as {
        choices?: Array<{ message?: { content?: unknown } }>;
      };
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw new Error("respons AI kosong");
      }
      const normalized = content
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "");
      const parsed = JSON.parse(normalized) as { status?: unknown };
      if (parsed.status !== "OK") throw new Error("respons JSON tidak berisi status OK");
    } catch (error) {
      throw new Error(
        `Uji inferensi mengembalikan respons tidak valid: ${
          error instanceof Error ? error.message : "format tidak dikenali"
        }`,
      );
    }
    return Date.now() - startedAt;
  }

  private reconcileComboHealth(route: StoredAiRoute, combos: string[]) {
    const current = route.comboHealth ?? {};
    route.comboHealth = Object.fromEntries(
      combos.map((combo) => [combo, current[combo] ?? { status: "unknown" }]),
    );
  }

  private healthyFallbackCombo(route: StoredAiRoute, failedCombo: string): string | undefined {
    return (route.availableCombos ?? []).find(
      (combo) => combo !== failedCombo && route.comboHealth?.[combo]?.status === "healthy",
    );
  }

  private enableBestHealthyRoute(
    routes: StoredAiRoute[],
    excludedId: string,
  ): StoredAiRoute | undefined {
    const fallback = routes
      .filter(
        (candidate) =>
          candidate.id !== excludedId &&
          Boolean(candidate.combo) &&
          (candidate.lastTestStatus === "healthy" ||
            candidate.comboHealth?.[candidate.combo]?.status === "healthy"),
      )
      .sort((left, right) => right.priority - left.priority)[0];
    if (!fallback) return undefined;
    for (const candidate of routes) candidate.enabled = candidate.id === fallback.id;
    return fallback;
  }

  private setComboHealth(
    route: StoredAiRoute,
    combo: string,
    status: ComboHealth["status"],
    checkedAt: string,
    latencyMs?: number,
    message?: string,
  ) {
    route.comboHealth ??= {};
    route.comboHealth[combo] = {
      status,
      checkedAt,
      ...(latencyMs !== undefined ? { latencyMs } : {}),
      ...(message ? { message } : {}),
    };
  }

  private async updateRuntimeState(
    id: string,
    update: (route: StoredAiRoute, now: string, routes: StoredAiRoute[]) => void,
  ) {
    const routes = await this.withEnvironmentRoute();
    const route = routes.find((item) => item.id === id);
    if (!route) return;
    const now = new Date().toISOString();
    update(route, now, routes);
    route.updatedAt = now;
    await this.save(routes);
  }

  private providerFailureKind(status: number | undefined, message: string) {
    if (
      status === 401 ||
      /unauthori[sz]ed|forbidden|invalid[^\n]{0,40}(?:api.?key|token|credential)/i.test(message)
    ) {
      return "auth_failed" as const;
    }
    if (
      status === 402 ||
      /(?:quota|credit|balance|token)[^\n]{0,80}(?:habis|exhausted|insufficient|depleted|limit)/i.test(
        message,
      )
    ) {
      return "exhausted" as const;
    }
    if (status === 429 || /rate.?limit|too many requests/i.test(message)) {
      return "rate_limited" as const;
    }
    return null;
  }

  private applyProviderFailureState(
    route: StoredAiRoute,
    status: number | undefined,
    message: string,
    now: string,
  ): boolean {
    const kind = this.providerFailureKind(status, message);
    if (!kind) return false;
    route.quotaStatus = kind;
    route.quotaMessage =
      kind === "auth_failed"
        ? `Otorisasi provider ditolak (HTTP ${status ?? 401}). API key mungkin salah, kedaluwarsa, atau tidak berhak memakai combo ini.`
        : kind === "exhausted"
          ? "Kuota/token combo habis. Rute dinonaktifkan; aktifkan combo cadangan."
          : "Combo terkena rate limit sementara dan akan dicoba kembali otomatis.";
    route.quotaCheckedAt = now;
    if (kind === "auth_failed" || kind === "exhausted") {
      route.enabled = false;
      route.lastTestStatus = "failed";
      route.lastTestAt = now;
      route.lastTestMessage = route.quotaMessage;
      delete route.retryAfter;
    } else {
      route.retryAfter = new Date(Date.now() + 5 * 60_000).toISOString();
    }
    return true;
  }

  private statusFromError(error: unknown): number | undefined {
    const message = error instanceof Error ? error.message : String(error ?? "");
    const match = message.match(/\bHTTP\s+(\d{3})\b/i);
    return match ? Number(match[1]) : undefined;
  }

  private safeErrorMessage(error: unknown) {
    const raw = error instanceof Error ? error.message : String(error ?? "");
    if (/524|cloudflare/i.test(raw)) {
      return "Gateway 9Router belum menyelesaikan permintaan dalam batas waktu.";
    }
    if (/timeout|timed?\s*out|aborted/i.test(raw)) {
      return "Endpoint 9Router belum merespons dalam batas waktu uji.";
    }
    const plain = raw
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return plain.slice(0, 180) || "Uji koneksi gagal";
  }
}
