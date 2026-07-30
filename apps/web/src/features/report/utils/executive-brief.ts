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
}

function concise(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function numbered(items: string[], limit: number, itemLength: number): string {
  return items
    .map((item) => concise(item, itemLength))
    .filter(Boolean)
    .slice(0, limit)
    .map((item, index) => `${index + 1}. ${item}`)
    .join("\n");
}

export function buildExecutiveWhatsAppBrief(input: ExecutiveBriefInput): string {
  const generatedAt = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(input.generatedAt));
  const executiveSummary =
    concise(input.executiveSummary || input.situationOverview, 900) ||
    "Ringkasan eksekutif belum tersedia.";
  const judgments = numbered(input.keyJudgments, 3, 280);
  const risk = concise(input.threatAssessment || input.impactAssessment, 450);
  const actions = numbered(input.priorityActions, 3, 220);

  return [
    "*SIOS — RINGKASAN EKSEKUTIF*",
    `*${input.title}*`,
    `Waktu: ${generatedAt} WIB`,
    `Confidence: ${input.confidence}`,
    "",
    "*Ringkasan*",
    executiveSummary,
    ...(judgments ? ["", "*Penilaian Kunci*", judgments] : []),
    ...(risk ? ["", "*Risiko Utama*", risk] : []),
    ...(actions ? ["", "*Tindakan Prioritas*", actions] : []),
    "",
    "_Sumber: SIOS Platform — Instagram, TikTok, Twitter/X, dan News._",
  ]
    .filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
    .join("\n")
    .trim();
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
