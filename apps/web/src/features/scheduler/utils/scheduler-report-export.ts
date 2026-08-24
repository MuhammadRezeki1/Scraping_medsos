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
  const findings = uniqueItems(
    report.keyJudgments.length > 0
      ? report.keyJudgments
      : report.findings.filter(isReadableNarrative),
    5,
  );
  const commentInsights = uniqueItems(
    report.controversialCommentInsights.filter(isReadableNarrative),
    3,
  );
  const representativeComments = selectRepresentativeComments(report, 5);
  const recommendations = uniqueItems(
    report.priorityActions.length > 0
      ? report.priorityActions
      : report.recommendations.filter(isReadableNarrative),
    5,
  );

  const lines = [
    "*SUMMARY LAPORAN OSINT INTELLIGENCE O.M.E.G.A.*",
    `*ISU ${issue.toLocaleUpperCase("id-ID")}*`,
    `*Periode Data:* ${period}`,
    `*Waktu Penarikan Data:* ${extractionWindow}`,
    `*Tanggal Laporan:* ${formatDate(report.updatedAt)}`,
    "",
    "*1. Gambaran Situasi*",
    cleanParagraph(report.executiveSummary || report.summary || report.context),
    "",
    "*2. Narasi dan Temuan Utama*",
    ...(findings.length > 0
      ? findings.map((item, index) => `*${index + 1}.* ${cleanParagraph(item)}`)
      : ["Belum ada temuan utama yang terstruktur."]),
    "",
    "*3. Suara Publik dari Komentar*",
    ...(commentInsights.length > 0
      ? commentInsights.map((item) => `- ${cleanParagraph(item)}`)
      : []),
    ...(representativeComments.length > 0
      ? representativeComments.map((item) => `- ${item}`)
      : commentInsights.length === 0
        ? ["Belum ada komentar substantif yang dapat diringkas."]
        : []),
    "",
    "*4. Perkembangan yang Perlu Dipantau*",
    cleanParagraph(report.outlook || report.impactAssessment),
    "",
    "*5. Rekomendasi*",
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

function selectRepresentativeComments(report: SchedulerDailyReport, maximum: number): string[] {
  const blocked = /\b(?:anjing|bangsat|babi|tolol|goblok|bodoh|kontol|memek)\b/i;
  const seen = new Set<string>();
  return report.sources
    .flatMap((source) =>
      source.topComments.map((comment) => ({
        ...comment,
        platform: source.platform,
      })),
    )
    .filter((comment) => {
      const text = cleanInline(comment.text, 280);
      const normalized = text.toLocaleLowerCase("id-ID");
      if (text.length < 20 || blocked.test(text) || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    })
    .sort((left, right) => right.likes - left.likes)
    .slice(0, maximum)
    .map(
      (comment) =>
        `*${platformLabel(comment.platform)} / @${cleanInline(comment.author || "pengguna")}*: "${cleanInline(comment.text, 280)}"`,
    );
}

function isReadableNarrative(value: string): boolean {
  const cleaned = cleanInline(value, 1_200);
  return (
    cleaned.length >= 20 &&
    !/\b(?:batchId|status=success|entri analisis terstruktur)\b/i.test(cleaned) &&
    !/(?:belum (?:ada|tersedia).*komentar|komentar.*belum (?:ada|tersedia))/i.test(cleaned)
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
