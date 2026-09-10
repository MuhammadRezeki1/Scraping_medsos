import { sanitizeExecutiveText, saveExecutiveReportPdf } from "../../report/utils/report-pdf";
import type { SchedulerDailyReport } from "../types/scheduler.types";

export function saveSchedulerExecutivePdf(report: SchedulerDailyReport): void {
  saveExecutiveReportPdf({
    ...report,
    classification: "CONFIDENTIAL",
    formatLabel: "PANTAU ISU HARIAN",
    proContra: report.proContra,
    sources: report.sources.map((source) => ({
      ...source,
      stance: source.stance,
      summary: source.summary,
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
  const findings = uniqueItems(
    report.keyJudgments.length > 0
      ? report.keyJudgments
      : report.findings.filter(isReadableNarrative),
    3,
  );
  const commentInsights = uniqueItems(
    report.controversialCommentInsights.filter(isReadableNarrative),
    2,
  );
  const representativeComments = selectRepresentativeComments(report, 2);
  const recommendations = uniqueItems(
    report.priorityActions.length > 0
      ? report.priorityActions
      : report.recommendations.filter(isReadableNarrative),
    3,
  );

  const lines = [
    "*O.M.E.G.A. | RINGKASAN UNTUK PIMPINAN*",
    `*Isu:* ${issue}`,
    `*Periode Pantauan:* ${period}`,
    `*Diperbarui:* ${formatDate(report.updatedAt)}`,
    "",
    "*1. Situasi Utama*",
    cleanParagraph(report.executiveSummary || report.summary || report.context, 500),
    "",
    "*2. Narasi dan Temuan Utama*",
    ...(findings.length > 0
      ? findings.map((item, index) => `*${index + 1}.* ${cleanParagraph(item, 220)}`)
      : ["Belum ada temuan utama yang cukup kuat untuk diringkas."]),
    "",
    "*3. Respons Publik*",
    ...(commentInsights.length > 0
      ? commentInsights.map((item) => `- ${cleanParagraph(item, 250)}`)
      : []),
    ...(representativeComments.length > 0
      ? representativeComments.map((item) => `- ${item}`)
      : commentInsights.length === 0
        ? ["Belum ada komentar substantif yang dapat diringkas."]
        : []),
    "",
    "*4. Dampak dan Arah Perkembangan*",
    cleanParagraph(
      [report.impactAssessment, report.outlook].filter(Boolean).join(" ") || report.summary,
      450,
    ),
    "",
    "*5. Saran Tindakan*",
    ...(recommendations.length > 0
      ? recommendations.flatMap((item, index) => {
          const parsed = splitDecisionAction(cleanParagraph(item, 1_000));
          return parsed.reason
            ? [
                `*${index + 1}.* ${cleanParagraph(parsed.action, 180)}`,
                `   _Alasan:_ ${cleanParagraph(parsed.reason, 170)}`,
              ]
            : [`*${index + 1}.* ${cleanParagraph(parsed.action, 220)}`];
        })
      : ["Belum ada saran tindakan yang cukup kuat dari bahan yang tersedia."]),
    "",
    `Laporan lengkap: ${input.origin}/schedulers/${encodeURIComponent(
      input.schedulerId,
    )}/analysis?execution=${encodeURIComponent(input.executionId)}`,
  ];

  return fitWhatsappLength(
    lines.filter((line, index) => line !== "" || lines[index - 1] !== "").join("\n"),
    lines.at(-1) ?? "",
  );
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
      const text = cleanInline(comment.text, 180);
      const normalized = text.toLocaleLowerCase("id-ID");
      if (text.length < 20 || blocked.test(text) || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    })
    .sort((left, right) => right.likes - left.likes)
    .slice(0, maximum)
    .map(
      (comment) =>
        `*${platformLabel(comment.platform)} / @${cleanInline(comment.author || "pengguna")}*: "${cleanInline(comment.text, 180)}"`,
    );
}

function isReadableNarrative(value: string): boolean {
  const cleaned = cleanInline(value, 1_200);
  return (
    cleaned.length >= 20 &&
    !/\b(?:batchId|status=success|entri analisis terstruktur|partial|parsial|validator|validasi\s+(?:sumber|data|hasil|proses|teknis)|degraded|model\s+ai|sistem|otomatis|audit\s+teknis|engagement|posting(?:an)?\s+tertinggi)\b/i.test(
      cleaned,
    ) &&
    !/(?:belum (?:ada|tersedia).*komentar|komentar.*belum (?:ada|tersedia))/i.test(cleaned) &&
    !/\b(?:pembahasan\s+umum|tidak\s+memuat\s+rincian\s+subisu|tekanan\s+(?:publik\s+)?rendah|kerangka\s+respons\s+komunikasi|telaah\s+(?:terhadap\s+)?komentar|jaga\s+koordinasi\s+internal)\b/i.test(
      cleaned,
    )
  );
}

function splitDecisionAction(value: string): { action: string; reason: string } {
  const [rawAction, ...rawReason] = value.split(/\s*\|\s*Alasan\s*:\s*/i);
  return {
    action: rawAction?.trim() || value.trim(),
    reason: rawReason.join(" ").trim(),
  };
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

function cleanParagraph(value: string, maximum = 1_200): string {
  return cleanInline(value, maximum) || "Data belum tersedia.";
}

function fitWhatsappLength(value: string, reportLink: string): string {
  if (value.length <= 4_000) return value;
  const tail = `\n\n${reportLink}`;
  const candidate = value.slice(0, Math.max(1, 4_000 - tail.length - 4)).trimEnd();
  const paragraphEnd = candidate.lastIndexOf("\n\n");
  const head = (paragraphEnd >= 2_400 ? candidate.slice(0, paragraphEnd) : candidate).trimEnd();
  return `${head}\n...${tail}`;
}

function cleanInline(value: string, maximum = 180): string {
  const cleaned = sanitizeExecutiveText(
    value
      .replace(/<[^>]*>/g, " ")
      .replace(/[\u200B-\u200D\u202A-\u202E\u2066-\u2069]/g, "")
      .replace(/[*_~`]/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
  if (cleaned.length <= maximum) return cleaned;
  const candidate = cleaned.slice(0, maximum - 3).trimEnd();
  const wordEnd = candidate.lastIndexOf(" ");
  const safe = (wordEnd >= maximum * 0.65 ? candidate.slice(0, wordEnd) : candidate)
    .trimEnd()
    .replace(/[.,;:!?]+$/, "");
  return `${safe}...`;
}
