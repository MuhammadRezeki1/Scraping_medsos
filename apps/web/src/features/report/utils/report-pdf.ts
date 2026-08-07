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
  classification?: "PUBLIC" | "INTERNAL" | "CONFIDENTIAL" | undefined;
  sources: ExecutivePdfSource[];
}

export function saveExecutiveReportPdf(report: ExecutivePdfInput) {
  const blob = createExecutiveReportPdfBlob(report);
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeFilename(report.title)}.pdf`;
  window.document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

export function createExecutiveReportPdfBlob(report: ExecutivePdfInput): Blob {
  const createdAt = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(report.updatedAt));
  const document = new PdfDocument(report.title);
  document.cover({
    title: report.title,
    keyword: report.queries.join(", ") || report.context || "-",
    date: `${createdAt} WIB`,
    reference: report.id || "OMEGA-AUTO",
    classification: report.classification ?? "INTERNAL",
  });

  document.chapter(
    "EXECUTIVE SUMMARY",
    report.executiveSummary || report.summary || "Ringkasan eksekutif belum tersedia.",
  );
  document.chapter("ASSESSMENT", [
    `Penilaian ancaman: ${report.threatAssessment || "Belum tersedia."}`,
    `Framing percakapan: ${report.sentiment || "data tidak tersedia"}`,
  ]);
  document.chapter("KEY FINDINGS", numberedLines(report.keyJudgments ?? report.findings));
  document.chapter("STRATEGIC IMPLICATION", [
    report.impactAssessment || "Dampak strategis belum tersedia.",
    report.outlook ? `Proyeksi: ${report.outlook}` : "",
  ]);
  document.chapter(
    "RECOMMENDATION",
    numberedLines(report.priorityActions ?? report.recommendations),
  );

  document.chapter(
    "BAGIAN A - LAPORAN ANALISIS HARIAN",
    "Temuan pada bagian ini menjelaskan data terhimpun dan dasar analitisnya.",
  );
  document.chapter("I. Cakupan dan Kualitas Data", [
    report.context || "Konteks tidak tersedia.",
    `Keyword/hashtag: ${report.queries.join(", ") || "-"}`,
    `Postingan terhimpun: ${report.sources.length}`,
    `Entri analisis terstruktur: ${report.sourceCount}`,
    `Framing/sentimen konten: ${report.sentiment || "data tidak tersedia"}`,
    "Metrik yang tidak tersedia dari platform tidak ditafsirkan sebagai nol.",
  ]);
  document.chapter("II. Gambaran Umum dan Distribusi Sumber", [
    report.summary || "Belum ada gambaran umum.",
    ...numberedLines(report.sourceOverview),
  ]);
  document.chapter("III. Tema, Narasi, dan Temuan Analitis", [
    "Isu utama:",
    ...numberedLines(report.issues),
    "Temuan:",
    ...numberedLines(report.findings),
    "Kebutuhan analisis lanjutan:",
    ...numberedLines(report.recommendations),
  ]);
  document.chapter(
    "IV. Komentar Terpilih dan Keterbatasan",
    numberedLines(report.controversialCommentInsights),
  );
  document.chapter(
    "BAGIAN B - RINGKASAN EKSEKUTIF FINAL",
    report.executiveSummary || report.summary,
  );
  document.chapter("V. Situasi, Dampak, dan Proyeksi", [
    `Situasi: ${report.situationOverview || "Produk intelijen belum tersedia."}`,
    `Dampak: ${report.impactAssessment || "Belum tersedia."}`,
    `Proyeksi: ${report.outlook || "Belum tersedia."}`,
    `Penilaian ancaman: ${report.threatAssessment || "Belum tersedia."}`,
  ]);
  document.chapter("VI. Penilaian, Indikator, dan Rekomendasi Prioritas", [
    "Penilaian kunci:",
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

  return document.toBlob(report.id || "OMEGA-AUTO", createdAt);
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
      .slice(0, 80) || "omega-report"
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

  cover(input: {
    title: string;
    keyword: string;
    date: string;
    reference: string;
    classification: string;
  }) {
    const page = this.currentPage();
    page.push("0.122 0.306 0.475 rg 0 0 595.28 841.89 re f");
    page.push("0.961 0.969 0.976 rg 48 630 499.28 2 re f");
    this.drawCentered("O.M.E.G.A", 28, 750, "1 1 1 rg");
    this.drawCentered(
      "OPEN-SOURCE MEDIA EXTRACTION & GRAPH ANALYTICS",
      9,
      722,
      "0.78 0.86 0.92 rg",
    );
    this.drawCentered("EXECUTIVE INTELLIGENCE REPORT", 18, 650, "1 1 1 rg");
    this.drawCentered(input.title, 16, 565, "1 1 1 rg");
    this.drawCentered(`KEYWORD: ${input.keyword}`, 10, 520, "0.88 0.92 0.95 rg");
    this.drawCentered(input.date, 10, 485, "0.88 0.92 0.95 rg");
    page.push("0.055 0.165 0.255 rg 82 225 431 145 re f");
    this.drawAt(`REFERENCE ID  ${input.reference}`, 98, 330, 10, "1 1 1 rg");
    this.drawAt(`CLASSIFICATION  ${input.classification}`, 98, 295, 10, "1 1 1 rg");
    this.drawAt(
      "Prepared automatically by OMEGA Intelligence Engine",
      98,
      260,
      9,
      "0.78 0.86 0.92 rg",
    );
    this.addPage();
  }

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
    this.currentPage().push(
      `0.122 0.306 0.475 rg ${this.margin} ${(this.y + 4).toFixed(2)} ${this.contentWidth} 1.5 re f`,
    );
    this.y -= 11;
    this.heading(title, 13);
    if (Array.isArray(body)) {
      for (const item of body) this.text(item, 10);
    } else {
      this.text(body, 10);
    }
    this.gap(8);
  }

  toBlob(reference: string, createdAt: string) {
    const objects: string[] = [];
    objects.push("<< /Type /Catalog /Pages 2 0 R >>");
    const pageObjectStart = 4;
    const pageRefs = this.pages.map((_, index) => `${pageObjectStart + index * 2} 0 R`).join(" ");
    objects.push(`<< /Type /Pages /Kids [ ${pageRefs} ] /Count ${this.pages.length} >>`);
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

    this.pages.forEach((operations, index) => {
      const pageObjectId = pageObjectStart + index * 2;
      const contentObjectId = pageObjectId + 1;
      const pageNumber = index + 1;
      const chrome = [
        index > 0
          ? `0.122 0.306 0.475 rg 48 814 499.28 1 re f\nBT /F1 8 Tf 48 821 Td (O.M.E.G.A | EXECUTIVE INTELLIGENCE) Tj ET`
          : "",
        `0.45 0.45 0.45 rg BT /F1 7.5 Tf 48 24 Td (${pdfString(
          normalizePdfText(
            `OMEGA | ${reference} | ${createdAt} | Page ${pageNumber} of ${this.pages.length}`,
          ),
        )}) Tj ET`,
      ].filter(Boolean);
      const stream = [...operations, ...chrome].join("\n");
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
    this.y = this.pageHeight - this.margin - 28;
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

  private drawAt(value: string, x: number, y: number, size: number, color: string) {
    this.currentPage().push(
      `${color} BT /F1 ${size} Tf ${x} ${y} Td (${pdfString(normalizePdfText(value))}) Tj ET`,
    );
  }

  private drawCentered(value: string, size: number, y: number, color: string) {
    const normalized = normalizePdfText(value);
    const width = normalized.length * size * 0.5;
    this.drawAt(normalized, Math.max(this.margin, (this.pageWidth - width) / 2), y, size, color);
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
