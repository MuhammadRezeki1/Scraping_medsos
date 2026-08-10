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
  commentCount?: number;
  positiveCount?: number;
  negativeCount?: number;
  neutralCount?: number;
  sentiment?: string;
  positivePercent?: number;
  negativePercent?: number;
  neutralPercent?: number;
  attentionStatus?: string;
  reportUrl?: string;
  topics?: string[];
}

const TECHNICAL_TEXT =
  /\b(?:scrap(?:er|ing)|crawler|engine|api|endpoint|database|pipeline|job\s*id|provider\s+warning|confidence(?:\s+(?:score|level))?|hasil_pro_kontra|ranking\s+engine|review\s+manual\s+(?:pada\s+)?(?:data|materi)|data\s+terstruktur)\b/i;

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
  const window = normalized.slice(0, Math.max(0, maxLength - 3));
  const punctuation = Math.max(window.lastIndexOf(". "), window.lastIndexOf("; "));
  const space = window.lastIndexOf(" ");
  const cutAt = punctuation >= Math.floor(maxLength * 0.6) ? punctuation + 1 : space;
  return `${window.slice(0, Math.max(1, cutAt)).trimEnd().replace(/\.+$/g, "")}...`;
}

export function buildExecutiveWhatsAppBrief(input: ExecutiveBriefInput): string {
  const generatedAt = formatGeneratedAt(input.generatedAt);
  const issue = issueTitle(input.title, input.context);
  const executiveSummary = executiveParagraphs(input);
  const findings = executiveFindings(input);
  const actions = executiveActions(input, issue);
  const sourceCount = validCount(input.sourceCount);
  const newsCount = validCount(input.newsCount);
  const socialCount = sourceCount === null ? null : Math.max(0, sourceCount - (newsCount ?? 0));
  const commentCount = validCount(input.commentCount);
  const reportLocation = safeReportUrl(input.reportUrl);

  const lines = [
    "🛡️ *OMEGA | BRIEF INTELIJEN EKSEKUTIF*",
    "*RAHASIA*",
    "",
    `*Topik:* ${issue}`,
    `*Tanggal:* ${generatedAt}`,
    `*Cakupan:* ${coverageLine(socialCount, newsCount, commentCount)}`,
    "",
    "━━━━━━━━━━━━━━━━━━",
    "*RINGKASAN EKSEKUTIF*",
    "━━━━━━━━━━━━━━━━━━",
    "",
    ...executiveSummary,
    "",
    "*TEMUAN UTAMA*",
    ...findings.map((item, index) => `${index + 1}. ${item}`),
    "",
    "*SENTIMEN DAN FRAMING*",
    sentimentLine(input),
    framingLine(input),
    "",
    "*TINDAKAN PRIORITAS*",
    ...actions.map((item, index) => `${index + 1}. ${item}`),
    ...(reportLocation
      ? ["", "*AKSES LAPORAN*", reportLocation]
      : ["", "*AKSES LAPORAN*", "Tersedia pada dashboard OMEGA"]),
    "",
    "_OMEGA - Executive Intelligence_",
  ];

  return collapseBlankLines(lines).join("\n").trim();
}

export function resolveExecutiveWhatsAppBrief(
  generatedSummary: string | null | undefined,
  fallback: ExecutiveBriefInput,
): string {
  // Ringkasan tersimpan dapat berasal dari format lama dan memuat penanda internal.
  // Selalu susun ulang dari bidang laporan terstruktur agar hasil Copy WA konsisten.
  void generatedSummary;
  return buildExecutiveWhatsAppBrief(fallback);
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
  return `${part("day")} ${part("month")} ${part("year")} | ${part("hour")}.${part("minute")} WIB`;
}

function issueTitle(title: string, context: string): string {
  const cleaned = concise(title, 180)
    .replace(
      /^(?:pantau\s+(?:isu|issue)\s+harian|analisis\s+ai\s+pantau\s+harian|issue|isu)\s*[:—-]?\s*/i,
      "",
    )
    .split(/\s+[—-]\s+/)[0]
    ?.trim();
  return cleaned || concise(sanitizeExecutiveLanguage(context), 180) || "Isu belum ditentukan";
}

function validCount(value: number | undefined): number | null {
  return Number.isInteger(value) && Number(value) >= 0 ? Number(value) : null;
}

function validPercent(value: number | undefined): number | null {
  return Number.isFinite(value) && Number(value) >= 0 && Number(value) <= 100
    ? Math.round(Number(value) * 10) / 10
    : null;
}

function coverageLine(
  socialCount: number | null,
  newsCount: number | null,
  commentCount: number | null,
): string {
  const parts: string[] = [];
  if (socialCount !== null) parts.push(`${formatNumber(socialCount)} postingan media sosial`);
  if (newsCount !== null) parts.push(`${formatNumber(newsCount)} artikel berita`);
  if (commentCount !== null) parts.push(`${formatNumber(commentCount)} komentar`);
  return parts.length > 0 ? parts.join(" | ") : "Cakupan tersedia pada laporan lengkap";
}

function sentimentLine(input: ExecutiveBriefInput): string {
  const positiveCount = validCount(input.positiveCount);
  const negativeCount = validCount(input.negativeCount);
  const neutralCount = validCount(input.neutralCount);
  const total = (positiveCount ?? 0) + (negativeCount ?? 0) + (neutralCount ?? 0);
  if (total > 0 && positiveCount !== null && negativeCount !== null && neutralCount !== null) {
    return `Kontra/kritis ${formatNumber(negativeCount)} (${formatPercent(negativeCount, total)}) | Pro/mendukung ${formatNumber(positiveCount)} (${formatPercent(positiveCount, total)}) | Netral ${formatNumber(neutralCount)} (${formatPercent(neutralCount, total)}).`;
  }

  const negative = validPercent(input.negativePercent);
  const positive = validPercent(input.positivePercent);
  const neutral = validPercent(input.neutralPercent);
  if (negative !== null && positive !== null && neutral !== null) {
    return `Kontra/kritis ${negative}% | Pro/mendukung ${positive}% | Netral ${neutral}%.`;
  }
  if (isExtractiveFallbackSentiment(input.sentiment)) {
    return "Komposisi sentimen belum tersedia secara memadai.";
  }
  return sanitizeExecutiveLanguage(input.sentiment ?? "") || "Komposisi sentimen belum tersedia.";
}

function framingLine(input: ExecutiveBriefInput): string {
  const narrative = firstCompleteSentence(
    sanitizeExecutiveLanguage(input.impactAssessment || input.situationOverview),
  );
  if (narrative) return `Framing utama: ${concise(narrative, 360)}`;
  return "Framing utama mengikuti temuan dan isu material pada laporan lengkap.";
}

function executiveParagraphs(input: ExecutiveBriefInput): string[] {
  const first = sanitizeExecutiveLanguage(input.executiveSummary || input.situationOverview);
  const second = sanitizeExecutiveLanguage(input.impactAssessment || input.outlook);
  const paragraphs = [concise(first, 850), concise(second, 620)].filter(Boolean);
  return paragraphs.length > 0 ? paragraphs : ["Ringkasan eksekutif belum tersedia."];
}

function executiveFindings(input: ExecutiveBriefInput): string[] {
  const candidates = [
    ...input.keyJudgments,
    ...(input.topics ?? []),
    ...sentences(input.executiveSummary),
    ...sentences(input.situationOverview),
  ];
  const cleaned = uniqueCleanItems(candidates).slice(0, 4);
  return cleaned.length > 0
    ? cleaned.map((item) => concise(item, 360))
    : ["Temuan utama tersedia pada laporan eksekutif lengkap."];
}

function executiveActions(input: ExecutiveBriefInput, issue: string): string[] {
  const actions = uniqueCleanItems(input.priorityActions).filter(
    (item) => !TECHNICAL_TEXT.test(item),
  );
  if (actions.length > 0) return actions.slice(0, 4).map((item) => concise(item, 320));
  return [
    `Sampaikan penjelasan faktual dan terkoordinasi mengenai perkembangan ${issue}.`,
    "Prioritaskan respons pada isu yang paling material, dengan membedakan fakta terverifikasi, dugaan, dan persepsi publik.",
  ];
}

function sanitizeExecutiveLanguage(value: string): string {
  const cleaned = value
    .replace(/\[([^\]]+)]\(https?:\/\/[^)]+\)/gi, "$1")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\bSOURCE\s*\d+(?:\s*[-–]\s*\d+)?\b/gi, "")
    .replace(/[;,]?\s*confidence\b[^.!?]*(?:[.!?]|$)/gi, ".")
    .replace(/\bberdasarkan\s+AI\b/gi, "berdasarkan pemantauan")
    .replace(/\bhasil\s+model\b/gi, "hasil analisis")
    .replace(/\banalisis\s+AI\b/gi, "analisis")
    .replace(/\bpost\b/gi, "postingan")
    .replace(/@?_?bangkumiso8\b/gi, "")
    .replace(/\b(?:Mang\s+Doel(?:\s+Doel)?|Bang\s+Kumis)\b/gi, "")
    .replace(/\(\s*(?:,\s*)?\)/g, "")
    .replace(/\b(?:N\/?A|TBD|Unknown|null|undefined)\b/gi, "")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/\.{2,}/g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();

  return sentences(cleaned)
    .filter((sentence) => !TECHNICAL_TEXT.test(sentence))
    .join(" ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function uniqueCleanItems(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    if (/https?:\/\/|\bSOURCE\s*\d+|\bconfidence\b|hasil_pro_kontra/i.test(raw)) continue;
    const value = sanitizeExecutiveLanguage(raw);
    const normalized = value.toLocaleLowerCase("id-ID").replace(/\s+/g, " ").trim();
    if (value.length < 24 || TECHNICAL_TEXT.test(value) || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(value);
  }
  return result;
}

function sentences(value: string): string[] {
  return value
    .split(/(?<=[.!?])\s+|\n+/)
    .map((item) => item.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);
}

function firstCompleteSentence(value: string): string {
  return sentences(value).find((item) => item.length >= 30) ?? "";
}

function isExtractiveFallbackSentiment(value: string | undefined): boolean {
  const normalized = value?.trim().toLocaleLowerCase("id-ID") ?? "";
  return normalized.includes("ekstraktif") || normalized === "campuran/netral";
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

function formatNumber(value: number): string {
  return new Intl.NumberFormat("id-ID").format(value);
}

function formatPercent(value: number, total: number): string {
  return `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format((value / total) * 100)}%`;
}

function collapseBlankLines(lines: string[]): string[] {
  return lines.filter((line, index) => line !== "" || lines[index - 1] !== "");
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
