import { saveExecutiveReportPdf } from "../../report/utils/report-pdf";
import type { SchedulerDailyReport } from "../types/scheduler.types";

export function saveSchedulerExecutivePdf(report: SchedulerDailyReport): void {
  saveExecutiveReportPdf({
    ...report,
    classification: "CONFIDENTIAL",
    proContra: report.proContra,
    sources: report.sources.map((source) => ({
      ...source,
      likes: source.likesCount,
      views: source.viewsCount,
      comments: source.commentsCount,
      shares: source.sharesCount,
    })),
  });
}

export function buildSchedulerWhatsAppBrief(
  report: SchedulerDailyReport,
  input: {
    schedulerId: string;
    executionId: string;
    origin: string;
    executionStartedAt?: string | null;
    executionFinishedAt?: string | null;
  },
): string {
  const issue = cleanInline(report.queries.filter(Boolean).join(" & ") || report.title);
  const period = sourcePeriod(report);
  const extractionWindow = dateTimeWindow(
    input.executionStartedAt ?? report.processingMetrics.queuedAt,
    input.executionFinishedAt ?? report.processingMetrics.reportFinishedAt ?? report.updatedAt,
  );
  const platformStats = [...groupSources(report).entries()].sort(
    ([left], [right]) => platformOrder(left) - platformOrder(right),
  );
  const classifiedTotal =
    report.proContra.proCount + report.proContra.kontraCount + report.proContra.neutralCount;
  const topEngagement = [...report.sources]
    .sort((left, right) => engagementScore(right) - engagementScore(left))
    .slice(0, 3);
  const findings = uniqueItems(
    report.keyJudgments.length > 0 ? report.keyJudgments : report.findings,
    5,
  );
  const recommendations = uniqueItems(
    report.priorityActions.length > 0 ? report.priorityActions : report.recommendations,
    5,
  );

  const lines = [
    "*SUMMARY LAPORAN OSINT INTELLIGENCE O.M.E.G.A.*",
    `*ISU ${issue.toLocaleUpperCase("id-ID")}*`,
    `*Periode Data:* ${period}`,
    `*Waktu Penarikan Data:* ${extractionWindow}`,
    `*Tanggal Laporan:* ${formatDate(report.updatedAt)}`,
    "",
    "*1. Ruang Lingkup*",
    cleanParagraph(report.context || report.situationOverview),
    `Total data yang digunakan Schedule sebanyak *${formatNumber(report.sources.length)} post*, dengan rincian:`,
    ...platformStats.map(
      ([platform, sources]) =>
        `• *${platformLabel(platform)}:* ${formatNumber(sources.length)} post`,
    ),
    "",
    "*2. Hasil Klasifikasi*",
    `Dari *${formatNumber(classifiedTotal)} post* yang memiliki hasil klasifikasi Schedule:`,
    `• *PRO:* ${formatNumber(report.proContra.proCount)} post`,
    `• *KONTRA:* ${formatNumber(report.proContra.kontraCount)} post`,
    `• *NETRAL:* ${formatNumber(report.proContra.neutralCount)} post`,
    cleanParagraph(report.proContra.overview || report.sentiment),
    "",
    "*3. Ringkasan per Platform*",
    ...platformStats.flatMap(([platform, sources]) => {
      const totals = sources.reduce(
        (value, source) => ({
          views: value.views + source.viewsCount,
          likes: value.likes + source.likesCount,
          comments: value.comments + source.commentsCount,
          shares: value.shares + source.sharesCount,
        }),
        { views: 0, likes: 0, comments: 0, shares: 0 },
      );
      return [
        `*${platformLabel(platform)} - ${formatNumber(sources.length)} post*`,
        `• Views: ${formatNumber(totals.views)} | Likes: ${formatNumber(totals.likes)} | Komentar: ${formatNumber(totals.comments)} | Shares: ${formatNumber(totals.shares)}`,
      ];
    }),
    "",
    "*4. Metrik Engagement Kunci*",
    ...(topEngagement.length > 0
      ? topEngagement.flatMap((source) => [
          `• *${platformLabel(source.platform)} / ${cleanInline(source.author || "Akun tidak tersedia")}*`,
          `Views: *${formatNumber(source.viewsCount)}* | Likes: *${formatNumber(source.likesCount)}* | Komentar: *${formatNumber(source.commentsCount)}* | Shares: *${formatNumber(source.sharesCount)}*`,
          `Konteks: ${cleanInline(source.caption || source.query || "Konteks tidak tersedia", 280)}`,
        ])
      : ["Belum ada metrik engagement postingan yang tersedia."]),
    "",
    "*5. Temuan Utama*",
    ...(findings.length > 0
      ? findings.map((item, index) => `*${index + 1}.* ${cleanParagraph(item)}`)
      : ["Belum ada temuan utama yang terstruktur."]),
    "",
    "*6. Kesimpulan*",
    cleanParagraph(report.executiveSummary || report.summary),
    "",
    "*7. Rekomendasi*",
    ...(recommendations.length > 0
      ? recommendations.map((item, index) => `*${index + 1}.* ${cleanParagraph(item)}`)
      : ["Belum ada rekomendasi terstruktur."]),
    "",
    `Laporan lengkap: ${input.origin}/schedulers/${encodeURIComponent(
      input.schedulerId,
    )}/analysis?execution=${encodeURIComponent(input.executionId)}`,
  ];

  return lines.filter((line, index) => line !== "" || lines[index - 1] !== "").join("\n");
}

type ReportSource = SchedulerDailyReport["sources"][number];

function groupSources(report: SchedulerDailyReport): Map<string, ReportSource[]> {
  const groups = new Map<string, ReportSource[]>();
  for (const source of report.sources) {
    const platform = source.platform.toLocaleLowerCase("id-ID");
    groups.set(platform, [...(groups.get(platform) ?? []), source]);
  }
  return groups;
}

function sourcePeriod(report: SchedulerDailyReport): string {
  const timestamps = report.sources
    .map((source) => new Date(source.postedAt).getTime())
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  if (timestamps.length === 0) return "Periode data tidak tersedia";
  return `${formatDate(new Date(timestamps[0]!).toISOString())} - ${formatDate(
    new Date(timestamps[timestamps.length - 1]!).toISOString(),
  )}`;
}

function dateTimeWindow(from: string | null | undefined, to: string | null | undefined): string {
  return `${formatDateTime(from)} - ${formatDateTime(to)}`;
}

function formatDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Tanggal tidak tersedia";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(parsed);
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "waktu tidak tersedia";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "waktu tidak tersedia";
  return `${new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Jakarta",
  }).format(parsed)} WIB`;
}

function platformLabel(value: string): string {
  const normalized = value.toLocaleLowerCase("id-ID");
  if (normalized === "instagram") return "Instagram";
  if (normalized === "tiktok") return "TikTok";
  if (normalized === "twitter" || normalized === "x") return "Twitter/X";
  if (normalized === "news") return "News / Media Online";
  return cleanInline(value);
}

function platformOrder(value: string): number {
  const index = ["instagram", "tiktok", "twitter", "x", "news"].indexOf(
    value.toLocaleLowerCase("id-ID"),
  );
  return index < 0 ? 99 : index;
}

function engagementScore(source: ReportSource): number {
  return (
    source.viewsCount + source.likesCount * 4 + source.commentsCount * 8 + source.sharesCount * 6
  );
}

function uniqueItems(values: string[], maximum: number): string[] {
  const seen = new Set<string>();
  return values
    .filter((value) => {
      const normalized = cleanParagraph(value).toLocaleLowerCase("id-ID");
      if (!normalized || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    })
    .slice(0, maximum);
}

function cleanParagraph(value: string): string {
  return cleanInline(value, 1_200) || "Data belum tersedia.";
}

function cleanInline(value: string, maximum = 180): string {
  const cleaned = value
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u200B-\u200D\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/[*_~`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maximum) return cleaned;
  return `${cleaned.slice(0, maximum - 3).trimEnd()}...`;
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("id-ID").format(Math.max(0, Number(value) || 0));
}
