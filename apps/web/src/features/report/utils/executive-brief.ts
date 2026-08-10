export interface ExecutiveBriefInput {
  title: string;
  context: string;
  generatedAt: string;
  executiveSummary: string;
  situationOverview: string;
  impactAssessment: string;
  outlook: string;
  keyJudgments: string[];
  threatAssessment: string;
  priorityActions: string[];
  confidence: string;
  sourceCount?: number;
  newsCount?: number;
  sentiment?: string;
  positivePercent?: number;
  negativePercent?: number;
  neutralPercent?: number;
  attentionStatus?: string;
  reportUrl?: string;
  topics?: string[];
}

function concise(value: string, maxLength: number): string {
  const withoutMarkup = value
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u200B-\u200D\u202A-\u202E\u2066-\u2069]/g, "");
  const normalized = Array.from(withoutMarkup)
    .filter((character) => {
      const code = character.charCodeAt(0);
      return !(
        code <= 8 ||
        code === 11 ||
        code === 12 ||
        (code >= 14 && code <= 31) ||
        (code >= 127 && code <= 159)
      );
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function buildExecutiveWhatsAppBrief(input: ExecutiveBriefInput): string {
  const generatedAt = formatGeneratedAt(input.generatedAt);
  const issue = issueTitle(input.title, input.context);
  const executiveSummary = executiveParagraphs(input);
  const sourceCount = validCount(input.sourceCount);
  const newsCount = validCount(input.newsCount);
  const socialCount = sourceCount === null ? null : Math.max(0, sourceCount - (newsCount ?? 0));
  const attentionStatus = readableAssessment(
    concise(input.attentionStatus ?? "Perlu Review Analis", 80),
  );
  const reportLocation = safeReportUrl(input.reportUrl) ?? "Tersedia pada dashboard OMEGA";

  return [
    "🛡️ *OMEGA EXECUTIVE INTELLIGENCE ALERT*",
    "",
    "*Tanggal*",
    generatedAt,
    "",
    "*Topik Pemantauan*",
    issue,
    "",
    "━━━━━━━━━━━━━━━━━━",
    "*RINGKASAN EKSEKUTIF*",
    "━━━━━━━━━━━━━━━━━━",
    "",
    "*Data Diproses*",
    socialCount === null
      ? "• Postingan media sosial tidak tersedia"
      : `• ${new Intl.NumberFormat("id-ID").format(socialCount)} Postingan Media Sosial`,
    newsCount === null
      ? "• Artikel berita tidak tersedia"
      : `• ${new Intl.NumberFormat("id-ID").format(newsCount)} Artikel Berita`,
    "",
    "*Framing Percakapan*",
    framingLine(input),
    "",
    "*Assessment*",
    `🟡 ${attentionStatus}`,
    "",
    "━━━━━━━━━━━━━━━━━━",
    "*EXECUTIVE SUMMARY*",
    "━━━━━━━━━━━━━━━━━━",
    "",
    ...executiveSummary,
    "",
    "━━━━━━━━━━━━━━━━━━",
    "*AKSES LAPORAN*",
    "━━━━━━━━━━━━━━━━━━",
    "",
    reportLocation,
    "",
    "━━━━━━━━━━━━━━━━━━",
    "Generated Automatically by",
    "*OMEGA Intelligence Engine*",
  ]
    .filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
    .join("\n")
    .trim();
}

export function resolveExecutiveWhatsAppBrief(
  generatedSummary: string | null | undefined,
  fallback: ExecutiveBriefInput,
): string {
  const summary = generatedSummary?.trim();
  if (!summary) {
    return buildExecutiveWhatsAppBrief(fallback);
  }

  const reportLocation = safeReportUrl(fallback.reportUrl);
  if (!reportLocation || summary.includes(reportLocation)) {
    return summary;
  }

  return [
    summary,
    "",
    "━━━━━━━━━━━━━━━━━━",
    "📄 EXECUTIVE REPORT",
    "━━━━━━━━━━━━━━━━━━",
    "",
    reportLocation,
  ]
    .filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
    .join("\n")
    .trim();
}

function formatGeneratedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Waktu laporan tidak tersedia";
  const parts = new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Jakarta",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("day")} ${part("month")} ${part("year")} • ${part("hour")}.${part("minute")} WIB`;
}

function issueTitle(title: string, context: string): string {
  const cleaned = concise(title, 180)
    .replace(
      /^(?:pantau\s+isu\s+harian|analisis\s+ai\s+pantau\s+harian|issue|isu)\s*[:—-]?\s*/i,
      "",
    )
    .split(/\s+[—-]\s+/)[0]
    ?.trim();
  return cleaned || concise(context, 180) || "Isu belum ditentukan";
}

function validCount(value: number | undefined): number | null {
  return Number.isInteger(value) && Number(value) >= 0 ? Number(value) : null;
}

function validPercent(value: number | undefined): number | null {
  return Number.isFinite(value) && Number(value) >= 0 && Number(value) <= 100
    ? Math.round(Number(value))
    : null;
}

function framingLine(input: ExecutiveBriefInput): string {
  const narrative = sanitizeExecutiveLanguage(input.situationOverview || input.impactAssessment);
  if (narrative) return concise(narrative, 320);
  const negative = validPercent(input.negativePercent);
  const positive = validPercent(input.positivePercent);
  const neutral = validPercent(input.neutralPercent);
  if (negative !== null && positive !== null && neutral !== null) {
    if (positive >= negative && positive >= neutral)
      return `Percakapan cenderung positif (${positive}%), dengan respons publik yang relatif konstruktif.`;
    if (negative >= positive && negative >= neutral)
      return `Percakapan cenderung negatif (${negative}%) dan memerlukan pemantauan terhadap potensi eskalasi.`;
    return `Percakapan cenderung netral (${neutral}%) tanpa dominasi narasi yang signifikan.`;
  }
  if (isExtractiveFallbackSentiment(input.sentiment)) {
    return "Framing percakapan belum ditetapkan oleh analisis AI.";
  }
  const sentiment = concise(input.sentiment ?? "Belum tersedia", 160);
  return sanitizeExecutiveLanguage(sentiment) || "Framing percakapan belum tersedia.";
}

function isExtractiveFallbackSentiment(value: string | undefined): boolean {
  const normalized = value?.trim().toLocaleLowerCase("id-ID") ?? "";
  return normalized.includes("ekstraktif") || normalized === "campuran/netral";
}

function executiveParagraphs(input: ExecutiveBriefInput): string[] {
  const first = sanitizeExecutiveLanguage(input.executiveSummary || input.situationOverview);
  const second = sanitizeExecutiveLanguage(
    input.impactAssessment || input.outlook || input.keyJudgments[0] || "",
  );
  const paragraphs = [concise(first, 700), concise(second, 500)].filter(Boolean);
  return paragraphs.length > 0 ? paragraphs : ["Ringkasan eksekutif belum tersedia."];
}

function sanitizeExecutiveLanguage(value: string): string {
  return concise(value, 1_500)
    .replace(/\bberdasarkan\s+AI\b/gi, "berdasarkan pemantauan")
    .replace(/\bhasil\s+model\b/gi, "hasil analisis")
    .replace(/\bLLM\b/gi, "sistem analisis")
    .replace(/\bprovider\b/gi, "sumber layanan")
    .replace(/\bmachine\s+learning\b/gi, "analisis otomatis")
    .trim();
}

function readableAssessment(value: string): string {
  const clean = value || "Perlu Review Analis";
  if (clean !== clean.toLocaleUpperCase("id-ID")) return clean;
  return clean
    .toLocaleLowerCase("id-ID")
    .replace(/(^|\s)\p{L}/gu, (letter) => letter.toLocaleUpperCase("id-ID"));
}

function safeReportUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

export async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  textarea.remove();
}
