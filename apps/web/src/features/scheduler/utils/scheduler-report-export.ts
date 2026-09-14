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
    4,
  );
  const publicResponses = schedulerPublicResponses(report);
  const risks = uniqueItems(
    sentences(report.threatAssessment)
      .filter(isReadableNarrative)
      .concat(sentences(report.impactAssessment).filter(isRiskStatement)),
    3,
  );
  const recommendations = uniqueItems(
    report.priorityActions.length > 0
      ? report.priorityActions
      : report.recommendations.filter(isReadableNarrative),
    4,
  );
  const bottomLine = schedulerBottomLine(report);

  const lines = [
    "*O.M.E.G.A. | EXECUTIVE INTELLIGENCE BRIEF*",
    `*Isu:* ${issue}`,
    `*Periode:* ${period}`,
    `*Confidence:* ${cleanInline(report.confidence || "Belum ditetapkan", 100)}`,
    "",
    "*SITUASI*",
    cleanParagraph(report.executiveSummary || report.summary || report.context, 700),
    "",
    "*PENILAIAN UTAMA*",
    ...(findings.length > 0
      ? findings.map((item, index) => `*${index + 1}.* ${cleanParagraph(item, 340)}`)
      : ["Belum ada penilaian utama yang cukup kuat dalam korpus laporan."]),
    "",
    "*RESPONS PUBLIK*",
    ...publicResponses.map((item) => cleanParagraph(item, 380)),
    "",
    "*RISIKO UTAMA*",
    ...(risks.length > 0
      ? risks.map((item) => `- ${cleanParagraph(item, 340)}`)
      : ["Belum ada risiko spesifik yang dapat ditetapkan dari bukti dalam korpus."]),
    "",
    "*ARAH TINDAKAN*",
    ...(recommendations.length > 0
      ? recommendations.flatMap((item, index) => {
          const parsed = splitDecisionAction(cleanParagraph(item, 1_000));
          return parsed.reason
            ? [
                `*${index + 1}.* ${cleanParagraph(parsed.action, 220)} _Alasan: ${cleanParagraph(parsed.reason, 220)}_`,
              ]
            : [`*${index + 1}.* ${cleanParagraph(parsed.action, 320)}`];
        })
      : ["Belum ada tindakan spesifik yang dapat ditetapkan dari bukti dalam korpus."]),
    "",
    "*BOTTOM LINE*",
    cleanParagraph(bottomLine, 520),
    "",
    `*Laporan lengkap:* ${input.origin}/schedulers/${encodeURIComponent(
      input.schedulerId,
    )}/analysis?execution=${encodeURIComponent(input.executionId)}`,
  ];

  return fitWhatsappLength(
    lines.filter((line, index) => line !== "" || lines[index - 1] !== "").join("\n"),
    lines.at(-1) ?? "",
  );
}

function schedulerPublicResponses(report: SchedulerDailyReport): string[] {
  const classified =
    report.proContra.proCount + report.proContra.kontraCount + report.proContra.neutralCount;
  const denominator =
    classified > 0
      ? `Pada ${new Intl.NumberFormat("id-ID").format(classified)} komentar yang diklasifikasikan: ${new Intl.NumberFormat("id-ID").format(report.proContra.proCount)} pro, ${new Intl.NumberFormat("id-ID").format(report.proContra.kontraCount)} kontra, dan ${new Intl.NumberFormat("id-ID").format(report.proContra.neutralCount)} netral.`
      : "Belum tersedia komentar yang dapat diklasifikasikan; respons publik tidak dapat disimpulkan dari korpus ini.";
  const analyses = uniqueItems(
    [
      report.proContra.overview,
      report.proContra.proAnalysis,
      report.proContra.kontraAnalysis,
      report.proContra.neutralAnalysis,
      ...report.controversialCommentInsights,
    ].filter(isReadableNarrative),
    2,
  );
  return [denominator, ...analyses];
}

function schedulerBottomLine(report: SchedulerDailyReport): string {
  const outlook = cleanInline(report.outlook, 1_200);
  const explicit = outlook.match(/(?:^|\s)BOTTOM\s+LINE\s*:\s*(.+)$/i)?.[1]?.trim();
  if (explicit) return explicit;
  return (
    sentences(outlook).at(-1) ||
    sentences(report.impactAssessment).at(-1) ||
    sentences(report.executiveSummary).at(-1) ||
    "Penilaian akhir belum dapat ditetapkan dari bukti dalam korpus."
  );
}

function isRiskStatement(value: string): boolean {
  return /\b(?:risiko|ancaman|vulnerability|kerentanan|konsekuensi|dampak)\b/i.test(value);
}

function sentences(value: string): string[] {
  return value
    .split(/(?<=[.!?])\s+|\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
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
