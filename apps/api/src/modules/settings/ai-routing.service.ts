import {
  BadGatewayException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";

const SETTING_KEY = "ai-routing-profiles-v1";

interface StoredAiRoute {
  id: string;
  name: string;
  baseUrl: string;
  combo: string;
  availableCombos?: string[];
  enabled: boolean;
  priority: number;
  encryptedApiKey: string;
  iv: string;
  authTag: string;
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
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

@Injectable()
export class AiRoutingService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    return (await this.stored()).map((item) => this.publicRoute(item));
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
      ...secret,
      createdAt: now,
      updatedAt: now,
    };
    await this.save([...routes, route]);
    return this.discover(route.id, input.enabled ?? false);
  }

  async update(id: string, input: Partial<AiRouteInput>) {
    const routes = await this.stored();
    const index = routes.findIndex((item) => item.id === id);
    if (index < 0) throw new NotFoundException("Konfigurasi 9Router tidak ditemukan");
    const current = routes[index]!;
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
      updated.enabled = input.enabled;
    }
    if (input.apiKey?.trim()) Object.assign(updated, this.encrypt(input.apiKey.trim()));
    routes[index] = updated;
    await this.save(routes);
    return this.publicRoute(updated);
  }

  async remove(id: string) {
    const routes = await this.stored();
    if (!routes.some((item) => item.id === id)) {
      throw new NotFoundException("Konfigurasi 9Router tidak ditemukan");
    }
    await this.save(routes.filter((item) => item.id !== id));
    return { deleted: true };
  }

  async test(id: string) {
    const routes = await this.stored();
    const index = routes.findIndex((item) => item.id === id);
    if (index < 0) throw new NotFoundException("Konfigurasi 9Router tidak ditemukan");
    const route = routes[index]!;
    const testedAt = new Date().toISOString();
    try {
      const combos = await this.fetchCombos(route.baseUrl, this.decrypt(route));
      route.availableCombos = combos;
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
      await this.verifyCombo(route.baseUrl, this.decrypt(route), route.combo);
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
      route.updatedAt = testedAt;
      await this.save(routes);
      throw new BadGatewayException(`9Router tidak dapat dihubungi: ${route.lastTestMessage}`);
    }
  }

  async discover(id: string, activateSelected?: boolean) {
    const routes = await this.stored();
    const index = routes.findIndex((item) => item.id === id);
    if (index < 0) throw new NotFoundException("Konfigurasi 9Router tidak ditemukan");
    const route = routes[index]!;
    const checkedAt = new Date().toISOString();
    try {
      const combos = await this.fetchCombos(route.baseUrl, this.decrypt(route));
      route.availableCombos = combos;
      route.lastDiscoveryAt = checkedAt;
      route.lastTestAt = checkedAt;
      if (route.combo && combos.includes(route.combo)) {
        route.enabled = activateSelected ?? route.enabled;
        route.lastTestStatus = "healthy";
        route.lastTestMessage = `${combos.length} combo/model ditemukan; ${route.combo} siap digunakan`;
      } else {
        route.combo = "";
        route.enabled = false;
        route.lastTestStatus = "healthy";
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

  async recordProviderSuccess(id: string) {
    if (id === "environment") return;
    await this.updateRuntimeState(id, (route, now) => {
      route.quotaStatus = "available";
      route.quotaMessage = "Permintaan AI terakhir berhasil";
      route.quotaCheckedAt = now;
      delete route.retryAfter;
    });
  }

  async recordProviderFailure(id: string, status: number | undefined, message: string) {
    if (id === "environment") return;
    if (!this.providerFailureKind(status, message)) return;
    await this.updateRuntimeState(id, (route, now) => {
      this.applyProviderFailureState(route, status, message, now);
    });
  }

  async candidates(): Promise<AiProviderCandidate[]> {
    const routes = await this.stored();
    let routeStateChanged = false;
    let decryptionFailure = false;
    const configured = routes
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
      .sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt))
      .flatMap((item): AiProviderCandidate[] => {
        try {
          return [
            {
              id: item.id,
              name: item.name,
              baseUrl: item.baseUrl,
              model: item.combo,
              apiKey: this.decrypt(item),
            },
          ];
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
    // Once Super Admin has configured routing, that list is authoritative.
    // Do not silently reuse an environment key after every saved route is
    // disabled, unavailable, rate-limited, or out of quota.
    if (configured.length > 0 || (routes.length > 0 && !decryptionFailure)) return configured;
    const apiKey = process.env.AI_API_KEY?.trim();
    return apiKey ? this.environmentCandidates(apiKey) : [];
  }

  private environmentCandidates(apiKey: string): AiProviderCandidate[] {
    const baseUrl = (process.env.AI_API_BASE_URL ?? "https://9router.netkrida.cloud/v1").replace(
      /\/+$/,
      "",
    );
    const models = [
      process.env.AI_PREFERRED_MODEL?.trim() || "ChatabotMini",
      process.env.AI_MODEL?.trim(),
      ...(process.env.AI_MODEL_FALLBACKS ?? "ComboChatBot").split(",").map((model) => model.trim()),
    ].filter((model): model is string => Boolean(model));
    return [...new Set(models)].map((model, index) => ({
      id: `environment:${model}`,
      name: index === 0 ? "Environment preferred" : "Environment fallback",
      baseUrl,
      model,
      apiKey,
    }));
  }

  private async stored(): Promise<StoredAiRoute[]> {
    const setting = await this.prisma.applicationSetting.findUnique({
      where: { key: SETTING_KEY },
    });
    return Array.isArray(setting?.value) ? (setting.value as unknown as StoredAiRoute[]) : [];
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
      enabled: item.enabled,
      priority: item.priority,
      apiKeyConfigured: Boolean(item.encryptedApiKey),
      maskedApiKey: "••••••••••••",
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

  private async fetchCombos(baseUrl: string, apiKey: string): Promise<string[]> {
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
      ? payload.data.filter((item) => String(item.owned_by ?? "").toLocaleLowerCase() === "combo")
      : [];
    const values = [
      ...(Array.isArray(payload.combos)
        ? payload.combos.map((item) =>
            typeof item === "string" ? item : String(item.id ?? item.name ?? ""),
          )
        : []),
      ...(comboModels.length > 0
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

  private async verifyCombo(baseUrl: string, apiKey: string, combo: string): Promise<void> {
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
        max_tokens: 128,
        reasoning_effort: "low",
        messages: [{ role: "user", content: "Balas tepat: OK" }],
      }),
      signal: AbortSignal.timeout(
        this.envTimeoutMs("AI_ROUTER_VERIFY_TIMEOUT_MS", 90_000, 180_000),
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
    } catch (error) {
      throw new Error(
        `Uji inferensi mengembalikan respons tidak valid: ${
          error instanceof Error ? error.message : "format tidak dikenali"
        }`,
      );
    }
  }

  private async updateRuntimeState(
    id: string,
    update: (route: StoredAiRoute, now: string) => void,
  ) {
    const routes = await this.stored();
    const route = routes.find((item) => item.id === id);
    if (!route) return;
    const now = new Date().toISOString();
    update(route, now);
    route.updatedAt = now;
    await this.save(routes);
  }

  private providerFailureKind(status: number | undefined, message: string) {
    if (
      status === 401 ||
      status === 403 ||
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
