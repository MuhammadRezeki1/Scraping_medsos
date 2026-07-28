export interface ExecutivePdfSource {
  platform: string;
  query?: string;
  author?: string | null;
  caption?: string | null;
  url: string;
  topComments?: Array<{ author: string; text: string; likes: number }>;
}

export interface ExecutivePdfInput {
  id?: string;
  title: string;
  status?: string;
  updatedAt: string;
  context: string;
  queries: string[];
  summary: string;
  sourceOverview: string[];
  controversialCommentInsights: string[];
  issues: string[];
  findings: string[];
  recommendations: string[];
  sentiment: string;
  sourceCount: number;
  executiveSummary?: string | undefined;
  situationOverview?: string | undefined;
  impactAssessment?: string | undefined;
  outlook?: string | undefined;
  keyJudgments?: string[] | undefined;
  threatAssessment?: string | undefined;
  indicators?: string[] | undefined;
  priorityActions?: string[] | undefined;
  confidence?: string | undefined;
  sources: ExecutivePdfSource[];
}

export function saveExecutiveReportPdf(report: ExecutivePdfInput) {
  const createdAt = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(report.updatedAt));
  const document = new PdfDocument(report.title);
  document.heading("SIOS PLATFORM", 11);
  document.heading(report.title, 18);
  document.text(
    [
      report.id ? `Reference ID: ${report.id}` : "",
      `Dibuat: ${createdAt} WIB`,
      `Status: ${report.status ?? "generated"}`,
    ]
      .filter(Boolean)
      .join(" | "),
    9,
  );
  document.gap(12);

  document.chapter(
    "BAB I - Ringkasan Eksekutif",
    report.executiveSummary || report.summary || "Belum ada analisis AI.",
  );
  document.chapter("BAB II - Context dan Ruang Lingkup", [
    report.context || "Context tidak tersedia.",
    `Keyword/hashtag: ${report.queries.join(", ") || "-"}`,
    `Posting sumber: ${report.sourceCount || report.sources.length}`,
    `Sentimen: ${report.sentiment || "unknown"}`,
  ]);
  document.chapter("BAB III - Analisis Sumber", [
    report.summary || "Belum ada analisis sumber.",
    ...numberedLines(report.sourceOverview),
  ]);
  document.chapter("BAB IV - Isu, Temuan, dan Rekomendasi", [
    "Isu utama:",
    ...numberedLines(report.issues),
    "Temuan:",
    ...numberedLines(report.findings),
    "Rekomendasi:",
    ...numberedLines(report.recommendations),
  ]);
  document.chapter(
    "BAB V - Komentar Kontroversial dengan Like Tertinggi",
    numberedLines(report.controversialCommentInsights),
  );
  document.chapter("BAB VI - Situasi, Dampak, dan Outlook", [
    `Situasi: ${report.situationOverview || "Produk intelijen belum tersedia."}`,
    `Dampak: ${report.impactAssessment || "Belum tersedia."}`,
    `Outlook: ${report.outlook || "Belum tersedia."}`,
    `Penilaian ancaman: ${report.threatAssessment || "Belum tersedia."}`,
    `Confidence: ${report.confidence || "belum ditentukan"}`,
  ]);
  document.chapter("BAB VII - Key Judgments, Indikator, dan Tindakan Prioritas", [
    "Key judgments:",
    ...numberedLines(report.keyJudgments ?? []),
    "Indikator:",
    ...numberedLines(report.indicators ?? []),
    "Tindakan prioritas:",
    ...numberedLines(report.priorityActions ?? []),
  ]);
  document.chapter(
    "Lampiran A - Dokumentasi Link Sumber",
    report.sources.length > 0
      ? report.sources.map(
          (source, index) =>
            `${index + 1}. ${source.platform} - ${source.author || source.query || "unknown"}\n` +
            `Caption: ${source.caption || "-"}\n` +
            `Link: ${source.url}`,
        )
      : ["Tidak ada link sumber."],
  );

  const commentSources = report.sources.filter(
    (source) => source.topComments && source.topComments.length > 0,
  );
  document.chapter(
    "Lampiran B - Komentar Teratas Per Posting",
    commentSources.length > 0
      ? commentSources.flatMap((source, sourceIndex) => [
          `${sourceIndex + 1}. ${source.platform} | ${source.url}`,
          ...(source.topComments ?? []).map(
            (comment, commentIndex) =>
              `${commentIndex + 1}. @${comment.author.replace(/^@/, "")} | ${comment.likes} likes | ${comment.text}`,
          ),
        ])
      : ["Tidak ada komentar tersimpan."],
  );

  const blob = document.toBlob();
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeFilename(report.title)}.pdf`;
  window.document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

function numberedLines(items: string[]) {
  return items.length > 0
    ? items.map((item, index) => `${index + 1}. ${item}`)
    : ["Tidak ada data."];
}

function safeFilename(value: string) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "sios-report"
  );
}

class PdfDocument {
  private readonly pageWidth = 595.28;
  private readonly pageHeight = 841.89;
  private readonly margin = 48;
  private readonly contentWidth = this.pageWidth - this.margin * 2;
  private pages: string[][] = [[]];
  private y = this.pageHeight - this.margin;

  constructor(private readonly title: string) {}

  heading(value: string, size = 14) {
    this.ensureSpace(size + 12);
    this.drawText(value, size, true);
    this.y -= 8;
  }

  text(value: string, size = 10) {
    for (const paragraph of this.paragraphs(value)) {
      const lines = this.wrap(paragraph, size);
      for (const line of lines) this.drawText(line, size, false);
      this.y -= 4;
    }
  }

  gap(value: number) {
    this.y -= value;
  }

  chapter(title: string, body: string | string[]) {
    this.ensureSpace(80);
    this.heading(title, 13);
    if (Array.isArray(body)) {
      for (const item of body) this.text(item, 10);
    } else {
      this.text(body, 10);
    }
    this.gap(8);
  }

  toBlob() {
    const objects: string[] = [];
    objects.push("<< /Type /Catalog /Pages 2 0 R >>");
    const pageObjectStart = 4;
    const pageRefs = this.pages.map((_, index) => `${pageObjectStart + index * 2} 0 R`).join(" ");
    objects.push(`<< /Type /Pages /Kids [ ${pageRefs} ] /Count ${this.pages.length} >>`);
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

    this.pages.forEach((operations, index) => {
      const pageObjectId = pageObjectStart + index * 2;
      const contentObjectId = pageObjectId + 1;
      const stream = operations.join("\n");
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.pageWidth} ${this.pageHeight}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjectId} 0 R >>`,
      );
      objects.push(`<< /Length ${byteLength(stream)} >>\nstream\n${stream}\nendstream`);
    });

    const chunks = ["%PDF-1.4\n"];
    const offsets = [0];
    objects.forEach((object, index) => {
      offsets.push(byteLength(chunks.join("")));
      chunks.push(`${index + 1} 0 obj\n${object}\nendobj\n`);
    });
    const xrefOffset = byteLength(chunks.join(""));
    chunks.push(`xref\n0 ${objects.length + 1}\n`);
    chunks.push("0000000000 65535 f \n");
    offsets.slice(1).forEach((offset) => {
      chunks.push(`${String(offset).padStart(10, "0")} 00000 n \n`);
    });
    chunks.push(
      `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info << /Title (${pdfString(this.title)}) >> >>\nstartxref\n${xrefOffset}\n%%EOF`,
    );
    return new Blob(chunks, { type: "application/pdf" });
  }

  private currentPage() {
    const page = this.pages[this.pages.length - 1];
    if (page) return page;
    this.addPage();
    return this.pages[this.pages.length - 1]!;
  }

  private addPage() {
    this.pages.push([]);
    this.y = this.pageHeight - this.margin;
  }

  private ensureSpace(required: number) {
    if (this.y - required < this.margin) this.addPage();
  }

  private drawText(value: string, size: number, bold: boolean) {
    this.ensureSpace(size + 6);
    const normalized = normalizePdfText(value);
    this.currentPage().push(
      `BT /F1 ${size} Tf ${this.margin} ${this.y.toFixed(2)} Td (${pdfString(
        bold ? normalized.toUpperCase() : normalized,
      )}) Tj ET`,
    );
    this.y -= size + 5;
  }

  private paragraphs(value: string) {
    return value
      .split(/\n+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private wrap(value: string, size: number) {
    const words = normalizePdfText(value).split(/\s+/).filter(Boolean);
    const maxChars = Math.max(32, Math.floor(this.contentWidth / (size * 0.52)));
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (next.length > maxChars && line) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
    return lines.length > 0 ? lines : [""];
  }
}

function normalizePdfText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pdfString(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function byteLength(value: string) {
  return new TextEncoder().encode(value).length;
}
