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
  sentiment?: string;
  attentionStatus?: string;
  reportUrl?: string;
  topics?: string[];
}

const TECHNICAL_TEXT =
  /\b(?:scrap(?:er|ing)|crawler|engine|api|endpoint|database|basis\s+data|pipeline|job\s*id|provider\s+warning|confidence(?:\s+(?:score|level))?|hasil_pro_kontra|ranking\s+engine|review\s+manual\s+(?:pada\s+)?(?:data|materi)|data\s+terstruktur|partial|parsial|validator|validasi\s+(?:sumber|data|hasil|proses|teknis)|degrad(?:ed|asi)|batch\s*id|model\s+ai|sistem|otomatis|audit\s+teknis)\b/i;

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
  const period = formatGeneratedAt(input.generatedAt);
  const issue = issueTitle(input.title, input.context);
  const executiveSummary = executiveParagraphs(input);
  const findings = executiveFindings(input);
  const actions = executiveActions(input, issue);
  const sourceCount = validCount(input.sourceCount);
  const newsCount = validCount(input.newsCount);
  const socialCount = sourceCount === null ? null : Math.max(0, sourceCount - (newsCount ?? 0));
  const commentCount = validCount(input.commentCount);
  const coverage = coverageLine(socialCount, newsCount, commentCount);
  const risks = uniqueCleanItems([
    ...sentences(input.threatAssessment),
    ...sentences(input.impactAssessment).filter((item) =>
      /\b(?:risiko|ancaman|kerentanan|konsekuensi|dampak)\b/i.test(item),
    ),
  ]).slice(0, 3);
  const publicResponse =
    commentCount && commentCount > 0
      ? `Pada subset ${formatNumber(commentCount)} komentar yang tersedia, ${concise(sanitizeExecutiveLanguage(input.sentiment || input.impactAssessment), 420) || "pola respons belum dapat diklasifikasikan secara memadai"}. Temuan ini tidak mewakili opini seluruh publik.`
      : "Belum tersedia komentar yang dapat dijadikan dasar klasifikasi; respons publik tidak dapat disimpulkan dari korpus ini.";
  const bottomLine =
    sentences(sanitizeExecutiveLanguage(input.outlook))
      .at(-1)
      ?.replace(/^BOTTOM\s+LINE\s*:\s*/i, "") ||
    sentences(sanitizeExecutiveLanguage(input.impactAssessment)).at(-1) ||
    sentences(sanitizeExecutiveLanguage(input.executiveSummary)).at(-1) ||
    "Penilaian akhir belum dapat ditetapkan dari bukti dalam korpus.";

  const lines = [
    "*O.M.E.G.A. | EXECUTIVE INTELLIGENCE BRIEF*",
    "",
    `*Isu:* ${issue}`,
    `*Periode:* ${period}`,
    `*Confidence:* ${concise(input.confidence, 100) || "Belum ditetapkan"}`,
    "",
    "*SITUASI*",
    coverage,
    ...executiveSummary,
    "",
    "*PENILAIAN UTAMA*",
    ...findings.map((item, index) => `*${index + 1}.* ${item}`),
    "",
    "*RESPONS PUBLIK*",
    publicResponse,
    "",
    "*RISIKO UTAMA*",
    ...(risks.length > 0
      ? risks.map((item) => `- ${concise(item, 360)}`)
      : ["Belum ada risiko spesifik yang dapat ditetapkan dari bukti dalam korpus."]),
    "",
    "*ARAH TINDAKAN*",
    ...actions.map((item, index) => `*${index + 1}.* ${item}`),
    "",
    "*BOTTOM LINE*",
    concise(bottomLine, 520),
    "",
    `*Laporan lengkap:* ${input.reportUrl || "Tersedia pada dashboard O.M.E.G.A."}`,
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

function coverageLine(
  socialCount: number | null,
  newsCount: number | null,
  commentCount: number | null,
): string {
  const parts: string[] = [];
  if (socialCount !== null) parts.push(`${formatNumber(socialCount)} postingan media sosial`);
  if (newsCount !== null) parts.push(`${formatNumber(newsCount)} artikel berita`);
  if (commentCount !== null && commentCount > 0) {
    parts.push(`${formatNumber(commentCount)} komentar`);
  }
  return parts.length > 0 ? parts.join(" | ") : "Cakupan tersedia pada laporan lengkap";
}

function executiveParagraphs(input: ExecutiveBriefInput): string[] {
  const summary = sanitizeExecutiveLanguage(input.executiveSummary || input.situationOverview);
  const impact = sanitizeExecutiveLanguage(input.impactAssessment);
  const outlook = sanitizeExecutiveLanguage(input.outlook);
  const paragraphs = [concise(summary, 1_300), concise(impact, 620), concise(outlook, 620)].filter(
    Boolean,
  );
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

function formatNumber(value: number): string {
  return new Intl.NumberFormat("id-ID").format(value);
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
