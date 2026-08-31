import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import {
  InvestigationStatus,
  QueuePriority,
  SchedulerStatus,
  SchedulerTriggerType,
  type Prisma,
} from "@prisma/client";
import { PrismaService } from "../../database/prisma.service";

interface GatraDefinition {
  key: string;
  label: string;
  context: string;
  queries: string[];
  excludedTerms: string[];
}

const GATRAS: GatraDefinition[] = [
  {
    key: "ideologi",
    label: "Ideologi",
    context:
      "Gatra Ideologi: dinamika Pancasila, konstitusi, kebangsaan, radikalisme, ekstremisme, separatisme, dan narasi anti-negara di Indonesia.",
    queries: [
      "Pancasila kebangsaan",
      "radikalisme ekstremisme Indonesia",
      "separatisme anti negara",
    ],
    excludedTerms: ["film", "game", "lirik", "jualan"],
  },
  {
    key: "politik",
    label: "Politik",
    context:
      "Gatra Politik: stabilitas pemerintahan, kebijakan publik, parlemen, pemilu, partai politik, dan kepercayaan publik di Indonesia.",
    queries: ["stabilitas politik Indonesia", "kebijakan pemerintah DPR", "pemilu partai politik"],
    excludedTerms: ["drama korea", "film", "game"],
  },
  {
    key: "ekonomi",
    label: "Ekonomi",
    context:
      "Gatra Ekonomi: inflasi, harga pangan, lapangan kerja, investasi, daya beli, perdagangan, fiskal, dan pertumbuhan ekonomi Indonesia.",
    queries: ["inflasi harga pangan", "daya beli lapangan kerja", "investasi pertumbuhan ekonomi"],
    excludedTerms: ["promo", "giveaway", "judi", "game"],
  },
  {
    key: "sosial",
    label: "Sosial",
    context:
      "Gatra Sosial: kesejahteraan, pendidikan, kesehatan, bantuan sosial, konflik horizontal, kemiskinan, dan pelayanan publik Indonesia.",
    queries: [
      "kesejahteraan sosial Indonesia",
      "pendidikan kesehatan masyarakat",
      "bantuan sosial konflik warga",
    ],
    excludedTerms: ["sinetron", "film", "game", "jualan"],
  },
  {
    key: "budaya",
    label: "Budaya",
    context:
      "Gatra Budaya: pelestarian budaya Indonesia, identitas nasional, bahasa, seni, warisan budaya, dan pengaruh budaya asing.",
    queries: [
      "pelestarian budaya Indonesia",
      "identitas nasional budaya",
      "warisan budaya pengaruh asing",
    ],
    excludedTerms: ["jual tiket", "promo", "game"],
  },
  {
    key: "pertahanan",
    label: "Pertahanan",
    context:
      "Gatra Pertahanan: kesiapan TNI, alutsista, perbatasan, kedaulatan, latihan militer, dan ancaman pertahanan Indonesia.",
    queries: [
      "pertahanan kedaulatan Indonesia",
      "TNI alutsista perbatasan",
      "latihan militer ancaman",
    ],
    excludedTerms: ["game", "film", "airsoft", "mainan"],
  },
  {
    key: "keamanan",
    label: "Keamanan",
    context:
      "Gatra Keamanan: keamanan dalam negeri, kriminalitas, terorisme, siber, hoaks, kerusuhan, bencana, dan gangguan ketertiban Indonesia.",
    queries: [
      "keamanan dalam negeri Indonesia",
      "ancaman siber hoaks",
      "terorisme kriminalitas kerusuhan",
    ],
    excludedTerms: ["game", "film", "prank"],
  },
];

@Injectable()
export class IpoleksosbudhankamScheduleService implements OnApplicationBootstrap {
  private readonly logger = new Logger(IpoleksosbudhankamScheduleService.name);

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    // Jadwal gatra bersifat opt-in. Setelah operator menghapus/menonaktifkan
    // konfigurasi, restart API tidak boleh membuatnya hidup kembali diam-diam.
    if (process.env.IPOLEKS_DEFAULT_SCHEDULES_ENABLED !== "true") return;
    setTimeout(() => void this.ensureDefaults(), 3_000).unref();
  }

  private async ensureDefaults(): Promise<void> {
    try {
      const workspaces = await this.prisma.workspace.findMany({
        where: { status: "ACTIVE" },
        select: { id: true },
      });
      for (const workspace of workspaces) {
        for (const [index, gatra] of GATRAS.entries()) {
          await this.ensureGatra(workspace.id, gatra, index);
        }
      }
      this.logger.log(
        `Jadwal default IPOLEKSOSBUDHANKAM siap untuk ${workspaces.length} workspace`,
      );
    } catch (error) {
      this.logger.warn(
        `Jadwal default IPOLEKSOSBUDHANKAM belum dapat disiapkan: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }

  private async ensureGatra(
    workspaceId: string,
    gatra: GatraDefinition,
    sequence: number,
  ): Promise<void> {
    const investigationTitle = `[IPOLEKSOSBUDHANKAM:${gatra.key}] Gatra ${gatra.label}`;
    let investigation = await this.prisma.investigation.findFirst({
      where: { workspaceId, title: investigationTitle, deletedAt: null },
      select: { id: true },
    });
    if (!investigation) {
      investigation = await this.prisma.investigation.create({
        data: {
          workspaceId,
          title: investigationTitle,
          description: `${gatra.context} Koleksi otomatis berurutan dari empat platform.`,
          platform: "multi-platform",
          target: gatra.key,
          status: InvestigationStatus.READY,
          createdBy: "user-admin",
        },
        select: { id: true },
      });
    }

    // Stagger default gatra runs by 30 minutes so they never compete for the
    // same execution window. The RabbitMQ scheduler consumer remains concurrency=1.
    const minute = sequence * 30;
    const hour = 1 + Math.floor(minute / 60);
    const minuteOfHour = minute % 60;
    const name = `[IPOLEKSOSBUDHANKAM] ${String(sequence + 1).padStart(2, "0")} ${gatra.label}`;
    const configuration = this.configuration(gatra, hour, minuteOfHour);
    const existing = await this.prisma.scheduler.findUnique({
      where: { workspaceId_name: { workspaceId, name } },
      select: { id: true, deletedAt: true, status: true },
    });
    if (existing) {
      await this.prisma.scheduler.update({
        where: { id: existing.id },
        data: {
          investigationId: investigation.id,
          triggerType: SchedulerTriggerType.CRON,
          cronExpression: `${minuteOfHour} ${hour} * * *`,
          priority: QueuePriority.NORMAL,
          maxRetries: 3,
          retryDelaySeconds: 45,
          configuration,
          deletedAt: null,
          ...(existing.deletedAt || existing.status === SchedulerStatus.CANCELLED
            ? {
                status: SchedulerStatus.SCHEDULED,
                nextRunAt: this.nextJakartaRun(hour, minuteOfHour),
              }
            : {}),
        },
      });
      return;
    }
    await this.prisma.scheduler.create({
      data: {
        workspaceId,
        investigationId: investigation.id,
        name,
        triggerType: SchedulerTriggerType.CRON,
        cronExpression: `${minuteOfHour} ${hour} * * *`,
        priority: QueuePriority.NORMAL,
        status: SchedulerStatus.SCHEDULED,
        maxRetries: 3,
        retryDelaySeconds: 45,
        nextRunAt: this.nextJakartaRun(hour, minuteOfHour),
        configuration,
      },
    });
  }

  private configuration(
    gatra: GatraDefinition,
    hour: number,
    minute: number,
  ): Prisma.InputJsonValue {
    const timezone = "Asia/Jakarta";
    const common = {
      lookback_days: 30,
      relevance_mode: "broad",
      excluded_terms: gatra.excludedTerms,
    };
    const tasks = gatra.queries.flatMap((query) => [
      {
        type: "engine_actor",
        platform: "instagram",
        actor: "keyword_search",
        mode: "async",
        params: {
          keyword: query,
          max_posts: 10,
          ...common,
        },
        priority: 3,
        timezone,
      },
      {
        type: "engine_actor",
        platform: "tiktok",
        actor: "keyword_search",
        mode: "async",
        params: { keyword: query, max_posts: 10, ...common },
        priority: 3,
        timezone,
      },
      {
        type: "engine_actor",
        platform: "twitter",
        actor: "twitter_search_tweets",
        mode: "async",
        params: {
          keyword: `${query} -filter:retweets`,
          lang: "id",
          limit: 10,
          product: "Latest",
          ...common,
        },
        priority: 3,
        timezone,
      },
      {
        type: "engine_actor",
        platform: "news",
        actor: "keyword_search",
        mode: "async",
        params: { keyword: query, max_articles: 10, ...common },
        priority: 3,
        timezone,
      },
    ]);
    return {
      type: "engine_actor_group",
      searchType: "keyword",
      relevanceMode: "strict",
      query: gatra.queries.join(", "),
      queries: gatra.queries,
      lookbackDays: 30,
      context: `[IPOLEKSOSBUDHANKAM:${gatra.key}] ${gatra.context}`,
      excludedTerms: gatra.excludedTerms,
      includeTopComments: true,
      commentLimits: { instagram: 100, tiktok: 100, twitter: 100 },
      scheduleTimes: [{ hour, minute }],
      tasks,
      timezone,
    } as Prisma.InputJsonValue;
  }

  private nextJakartaRun(hour: number, minute: number): Date {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    const candidate = new Date(
      Date.UTC(value("year"), value("month") - 1, value("day"), hour - 7, minute, 0),
    );
    if (candidate.getTime() <= now.getTime()) candidate.setUTCDate(candidate.getUTCDate() + 1);
    return candidate;
  }
}
