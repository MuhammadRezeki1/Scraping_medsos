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

function numbered(items: string[], limit: number): string {
  return items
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
  const judgments = numbered(input.keyJudgments, 4) || "Belum ada key judgment.";
  const actions = numbered(input.priorityActions, 4) || "Belum ada tindakan prioritas.";

  return [
    `*SIOS EXECUTIVE INTELLIGENCE BRIEF*`,
    `*${input.title}*`,
    `Waktu: ${generatedAt} WIB`,
    `Confidence: ${input.confidence}`,
    "",
    "*Kebutuhan Intelijen*",
    input.context || "Tidak dicantumkan.",
    "",
    "*Ringkasan Eksekutif*",
    input.executiveSummary,
    "",
    "*Situasi Saat Ini*",
    input.situationOverview,
    "",
    "*Key Judgments*",
    judgments,
    "",
    "*Dampak dan Risiko*",
    input.impactAssessment,
    input.threatAssessment ? `Ancaman: ${input.threatAssessment}` : "",
    "",
    "*Outlook*",
    input.outlook,
    "",
    "*Tindakan Prioritas*",
    actions,
    "",
    "_Sumber: SIOS Platform, data terbuka lintas media sosial dan berita._",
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
