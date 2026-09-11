export interface ExecutivePdfSource {
  platform: string;
  query?: string;
  author?: string | null;
  caption?: string | null;
  summary?: string | null | undefined;
  stance?: string | null | undefined;
  url: string;
  postedAt?: string;
  likes?: number;
  views?: number;
  comments?: number;
  shares?: number;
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
  formatLabel?: string | undefined;
  proContra?:
    | {
        proCount: number;
        kontraCount: number;
        neutralCount: number;
      }
    | undefined;
  commentCorpus?:
    | {
        scope: "schedule";
        capturedCount: number;
        uniqueCount: number;
        displayedLimitPerPost: number;
        platformCounts: Record<string, number>;
      }
    | undefined;
  sources: ExecutivePdfSource[];
}

interface ExecutiveInsight {
  headline: string;
  detail: string;
}

interface PlatformInsight {
  platform: string;
  insight: string;
  count: number;
}

interface PriorityAction {
  action: string;
  rationale: string;
  level: "HIGH" | "MEDIUM" | "LOW" | null;
}

interface ReportSection {
  title: string;
  paragraphs?: string[];
  insights?: ExecutiveInsight[];
  platforms?: PlatformInsight[];
  risk?: string;
  implication?: string;
  actions?: PriorityAction[];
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
  const reportDate = formatDate(report.updatedAt);
  const issue =
    sanitizeExecutiveText(report.queries.filter(Boolean).join(" & ") || report.title) ||
    "Laporan Intelijen";
  const platformCounts = countPlatforms(report.sources);
  const displayedComments = report.sources.reduce(
    (total, source) =>
      total +
      (Array.isArray(source.topComments)
        ? source.topComments.filter((comment) => Number(comment.likes) > 0).length
        : 0),
    0,
  );
  const capturedComments = Math.max(
    0,
    Number(report.commentCorpus?.capturedCount ?? displayedComments) || 0,
  );
  const uniqueComments = Math.max(
    0,
    Number(report.commentCorpus?.uniqueCount ?? capturedComments) || 0,
  );
  const coverageCount = Math.max(report.sourceCount, report.sources.length);
  const coverage =
    platformCounts.length > 0
      ? `${coverageCount} entri | ${platformCounts.length} platform | ${capturedComments} komentar schedule`
      : `${coverageCount} entri analisis`;
  const assessment = semanticUnique(
    [report.executiveSummary, report.summary, report.context]
      .filter((value): value is string => Boolean(value?.trim()))
      .flatMap((value) => executiveParagraphs(value, 4, 220)),
    [],
    4,
  );
  const keyFindingTexts = editorialCandidates(
    [
      ...(report.keyJudgments ?? []),
      report.executiveSummary ?? "",
      report.summary,
      ...report.findings,
    ],
    3,
  );
  const keyFindings = keyFindingTexts.map(toExecutiveInsight);
  const situation = executiveParagraphs(
    firstAvailable(report.situationOverview, report.summary, report.context),
    5,
    350,
  );
  const publicResponse = semanticUnique(
    [
      framingStatement(report),
      ...editorialCandidates(report.controversialCommentInsights, 3).filter(
        (item) => !isCommentCoverageDisclosure(item),
      ),
    ],
    [],
    3,
  );
  const platformOverview = buildPlatformOverview(
    platformCounts,
    report.sourceOverview,
    report.sources,
  );
  const narrativeTexts = semanticUnique(
    editorialCandidates(
      [...report.issues, report.situationOverview ?? "", report.executiveSummary ?? ""],
      10,
    ),
    keyFindingTexts,
    5,
  );
  const narratives = narrativeTexts.map(toExecutiveInsight);
  const criticalIssueTexts = semanticUnique(
    editorialCandidates(
      [
        ...report.issues,
        report.threatAssessment ?? "",
        report.impactAssessment ?? "",
        ...report.findings,
        ...(report.indicators ?? []),
      ],
      18,
    ),
    [...keyFindingTexts, ...narrativeTexts],
    5,
  );
  const criticalIssues = criticalIssueTexts.map(toExecutiveInsight);
  const risk = limitWords(firstAvailable(report.threatAssessment), 135);
  const implication = limitWords(firstAvailable(report.impactAssessment), 135);
  const actionEvidence = corpusActionEvidence(report, issue, [
    ...criticalIssueTexts,
    ...keyFindingTexts,
    ...narrativeTexts,
  ]);
  const requestedActions = cleanItems(report.priorityActions ?? report.recommendations, 8).filter(
    (item) =>
      !isNonSubstantiveAction(item) && isGroundedDecisionAction(item, issue, actionEvidence),
  );
  const fallbackActions = fallbackPriorityActions(issue, actionEvidence);
  const actionTexts = semanticUnique(
    requestedActions.length >= 2 ? requestedActions : [...requestedActions, ...fallbackActions],
    [],
    4,
  );
  const rationaleEvidence = semanticUnique(
    [risk, implication, ...criticalIssueTexts, ...keyFindingTexts].filter(Boolean),
    [],
    20,
  );
  const actions = actionTexts.map((action) => buildPriorityAction(action, rationaleEvidence));
  const conclusion = buildExecutiveConclusion(report, platformCounts);
  const sourcePeriod = reportSourcePeriod(report.sources, reportDate);
  const importantNote = reportImportantSituation(report);

  const document = new PdfDocument(sanitizeExecutiveText(report.title) || issue);
  document.executivePage({
    issue,
    period: `Hingga ${reportDate}`,
    reportDate,
    coverage,
    classification: classificationLabel(report.classification),
  });

  document.pageBreak();
  document.reportProfilePage({
    issue,
    formatLabel: sanitizeExecutiveText(report.formatLabel ?? "LAPORAN ANALISIS"),
    classification: classificationLabel(report.classification),
    period: sourcePeriod,
    reportDate,
    coverage: profileCoverage(coverageCount, platformCounts, capturedComments, uniqueComments),
    confidence: profileConfidence(report.confidence),
    importantNote,
  });

  document.pageBreak();
  document.section({
    title: "Ruang Lingkup Data",
    paragraphs: [
      `Laporan ini merangkum ${coverageCount} materi lintas kanal untuk isu ${issue}. Periode pemantauan mengikuti tanggal publikasi materi dalam korpus laporan.`,
      capturedComments > 0
        ? `${capturedComments} rekaman komentar yang dihimpun oleh schedule menjadi korpus analisis. Setelah deduplikasi, ${uniqueComments} komentar unik dinilai. Tampilan sumber dibatasi pada 10 komentar dengan like tertinggi per posting.`
        : "Belum ada komentar dari eksekusi schedule yang tersedia untuk dianalisis.",
      ...assessment,
    ],
  });
  document.section({
    title: "Matriks Ringkas Korpus",
    platforms: platformOverview,
  });

  document.pageBreak();
  document.section({
    title: "Metrik Engagement Kunci",
    insights: topEngagementInsights(report.sources),
  });
  if (keyFindings.length > 0) {
    document.section({ title: "Temuan Utama", insights: keyFindings });
  }

  const pages: ReportSection[][] = [
    [
      {
        title: "Dinamika Percakapan",
        paragraphs: situation,
        insights: narratives,
      },
      { title: "Sentimen dan Framing", paragraphs: publicResponse },
    ],
    [
      {
        title: "Isu yang Memerlukan Perhatian",
        insights: criticalIssues,
        risk,
        implication,
      },
    ],
    [{ title: "Tindakan Prioritas", actions }],
    [{ title: "Kesimpulan Eksekutif", paragraphs: conclusion }],
  ];

  for (const pageSections of pages) {
    const visible = pageSections.filter(hasSectionContent);
    if (visible.length === 0) continue;
    document.pageBreak();
    visible.forEach((section) => document.section(section));
  }

  document.sourceAppendix(report.sources);

  return document.toBlob();
}

function reportSourcePeriod(sources: ExecutivePdfSource[], reportDate: string): string {
  const timestamps = sources
    .map((source) => new Date(source.postedAt ?? "").getTime())
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  if (timestamps.length === 0) return `Hingga ${reportDate}; laporan dibuat ${reportDate}`;
  const first = formatDate(new Date(timestamps[0]!).toISOString());
  const last = formatDate(new Date(timestamps[timestamps.length - 1]!).toISOString());
  const period = first === last ? first : `${first} - ${last}`;
  return `${period}; laporan dibuat ${reportDate}`;
}

function profileCoverage(
  coverageCount: number,
  platformCounts: Array<{ platform: string; count: number }>,
  capturedComments: number,
  uniqueComments: number,
): string {
  const channels = platformCounts
    .map(({ platform, count }) => `${count} ${platformLabel(platform)}`)
    .join(", ");
  return channels
    ? `${coverageCount} materi pada ${platformCounts.length} kanal: ${channels}. Korpus komentar schedule: ${capturedComments} rekaman, ${uniqueComments} unik.`
    : `${coverageCount} materi relevan dalam korpus laporan.`;
}

function profileConfidence(value: string | undefined): string {
  const confidence = limitWords(
    (sanitizeExecutiveText(value ?? "") || "Belum ditetapkan").replace(/[.;,]+$/, ""),
    28,
  );
  return `${confidence}. Penilaian berlaku untuk korpus schedule ini.`;
}

function reportImportantSituation(report: ExecutivePdfInput): string {
  const candidates = editorialCandidates(
    [
      ...(report.keyJudgments ?? []),
      report.impactAssessment ?? "",
      report.threatAssessment ?? "",
      report.situationOverview ?? "",
      report.executiveSummary ?? "",
      report.summary,
    ],
    24,
  ).filter((value) => !isTechnicalSituationNote(value));
  const situational = candidates.find((value) =>
    /\b(?:dampak|risiko|ancaman|gangguan|korban|kerusakan|evakuasi|sebaran|wilayah|aktivitas|perkembangan|peningkatan|penurunan|potensi|respons|kebijakan|operasi|keselamatan|kesehatan|ekonomi|sosial|keamanan|transportasi)\b/i.test(
      value,
    ),
  );
  return limitWords(
    situational ??
      candidates[0] ??
      "Belum ada situasi penting yang dapat ditetapkan secara memadai dari korpus laporan ini.",
    72,
  );
}

function isTechnicalSituationNote(value: string): boolean {
  return (
    isTechnicalMetadataText(value) ||
    /\b(?:engine|pipeline|scrap(?:er|ing)|crawler|api|endpoint|database|job\s*ids?|batch|timeout|validator|validasi\s+(?:teknis|data)|model\s+ai|provider|status\s+sistem|degraded|partial|parsial|missing\s+metrics?|metrik\s+tidak\s+tersedia)\b/i.test(
      value,
    )
  );
}

function topEngagementInsights(sources: ExecutivePdfSource[]): ExecutiveInsight[] {
  return [...sources]
    .sort((left, right) => sourceEngagementScore(right) - sourceEngagementScore(left))
    .slice(0, 5)
    .map((source) => ({
      headline: `${platformLabel(source.platform.toLocaleLowerCase("id-ID"))} / ${sanitizeExecutiveText(source.author ?? "Akun tidak tersedia")}`,
      detail: `Views ${formatMetric(source.views)} | Likes ${formatMetric(source.likes)} | Komentar ${formatMetric(source.comments)} | Shares ${formatMetric(source.shares)}. ${limitWords(sanitizeExecutiveText(source.caption ?? ""), 38)}`,
    }));
}

function sourceEngagementScore(source: ExecutivePdfSource): number {
  return (
    Number(source.views ?? 0) +
    Number(source.likes ?? 0) * 4 +
    Number(source.comments ?? 0) * 8 +
    Number(source.shares ?? 0) * 6
  );
}

function formatMetric(value: number | undefined): string {
  return new Intl.NumberFormat("id-ID").format(Math.max(0, Number(value) || 0));
}

function framingStatement(report: ExecutivePdfInput): string {
  const framing = executiveParagraphs(
    firstAvailable(report.sentiment, report.impactAssessment, report.situationOverview),
    1,
    130,
  )[0];
  return framing ? `Framing utama: ${framing}` : "";
}

function isCommentCoverageDisclosure(value: string): boolean {
  return /\b(?:\d[\d.,]*|satu)\s+komentar\s+publik\b|\bsebagian\s+postingan\s+tidak\s+menyediakan\s+komentar\b|\bpembacaan\s+respons\s+publik\s+(?:bersifat|dibatasi)\b/i.test(
    value,
  );
}

function buildExecutiveConclusion(
  report: ExecutivePdfInput,
  platformCounts: Array<{ platform: string; count: number }>,
): [string, string] {
  const platforms = platformCounts.map(({ platform }) => platformLabel(platform));
  const platformText = joinIndonesian(platforms) || "seluruh kanal yang dipantau";
  const crossPlatformSummary = conclusionStatement(
    firstAvailable(report.situationOverview, report.executiveSummary, report.summary),
    125,
  );
  const finalAssessment = conclusionStatement(
    firstAvailable(
      report.outlook,
      [report.impactAssessment, report.threatAssessment].filter(Boolean).join(" "),
      report.executiveSummary,
    ),
    125,
  );

  return [
    `Secara lintas platform, pembahasan pada ${platformText} menunjukkan pola yang saling melengkapi. ${crossPlatformSummary || `Seluruh kanal memperlihatkan dinamika utama yang telah dijelaskan pada bagian awal laporan mengenai ${sanitizeExecutiveText(report.queries.join(" & ") || report.title)}.`}`,
    `Kesimpulannya, ${lowercaseFirst(finalAssessment || "perkembangan isu perlu ditangani secara terukur dengan mengacu pada temuan, framing utama, dampak, dan risiko yang telah diuraikan dalam laporan ini.")}`,
  ];
}

function conclusionStatement(value: string, maximumWords: number): string {
  const sentences = sanitizeExecutiveText(value)
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(
      (sentence) =>
        sentence.length >= 28 &&
        !isCommentCoverageDisclosure(sentence) &&
        !/\b\d[\d.,]*\s+(?:postingan|post|komentar|artikel|entri|sumber|materi|platform)\b/i.test(
          sentence,
        ),
    );
  return limitWords(sentences.slice(0, 3).join(" "), maximumWords);
}

function joinIndonesian(values: string[]): string {
  if (values.length <= 1) return values[0] ?? "";
  if (values.length === 2) return `${values[0]} dan ${values[1]}`;
  return `${values.slice(0, -1).join(", ")}, dan ${values.at(-1)}`;
}

function lowercaseFirst(value: string): string {
  return value ? `${value.charAt(0).toLocaleLowerCase("id-ID")}${value.slice(1)}` : value;
}

function hasSectionContent(section: ReportSection) {
  return Boolean(
    section.paragraphs?.length ||
    section.insights?.length ||
    section.platforms?.length ||
    section.risk ||
    section.implication ||
    section.actions?.length,
  );
}

function executiveParagraphs(value: string, maximumParagraphs: number, maximumWords: number) {
  const cleaned = sanitizeExecutiveText(value);
  if (!cleaned || isTechnicalMetadataText(cleaned)) return [];
  const availableSentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  const sentences: string[] = [];
  let wordsUsed = 0;
  for (const sentence of availableSentences) {
    const sentenceWords = sentence.split(/\s+/).filter(Boolean).length;
    if (sentences.length > 0 && wordsUsed + sentenceWords > maximumWords) break;
    sentences.push(
      sentences.length === 0 && sentenceWords > maximumWords
        ? limitWords(sentence, maximumWords)
        : sentence,
    );
    wordsUsed += sentenceWords;
  }
  if (sentences.length <= 1) return [sentences[0] ?? cleaned];
  if (sentences.length <= maximumParagraphs) return sentences;
  const paragraphs = sentences.slice(0, maximumParagraphs - 1);
  paragraphs.push(sentences.slice(maximumParagraphs - 1).join(" "));
  return paragraphs;
}

function toExecutiveInsight(value: string): ExecutiveInsight {
  const cleaned = sanitizeExecutiveText(value);
  const colon = cleaned.match(/^([^:]{12,90}):\s+(.+)$/);
  if (colon) {
    return { headline: colon[1]!.trim(), detail: colon[2]!.trim() };
  }
  const sentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length > 1) {
    return { headline: sentences[0]!.trim(), detail: sentences.slice(1).join(" ").trim() };
  }
  const clause = cleaned.match(/^(.{24,100}?)[;,]\s+(.+)$/);
  if (!clause && cleaned.length > 110) {
    const words = cleaned.split(/\s+/).filter(Boolean);
    const headlineWords = words.slice(0, 11);
    return {
      headline: headlineWords.join(" ").replace(/[,;:]$/g, ""),
      detail: words.slice(headlineWords.length).join(" "),
    };
  }
  return clause
    ? { headline: clause[1]!.trim(), detail: clause[2]!.trim() }
    : { headline: cleaned, detail: "" };
}

function buildPlatformOverview(
  platformCounts: Array<{ platform: string; count: number }>,
  sourceOverview: string[],
  sources: ExecutivePdfSource[],
): PlatformInsight[] {
  const available = cleanItems(
    sourceOverview.filter((item) => !hasInternalExportMarkers(item)),
    20,
  );
  const used = new Set<number>();
  return platformCounts.flatMap(({ platform, count }) => {
    const aliases = platformAliases(platform);
    const index = available.findIndex(
      (item, candidateIndex) =>
        !used.has(candidateIndex) &&
        aliases.some((alias) =>
          ` ${normalizeComparison(item)} `.includes(` ${normalizeComparison(alias)} `),
        ),
    );
    const rawInsight = index >= 0 ? available[index]! : "";
    if (index >= 0) used.add(index);
    const prefix = new RegExp(`^(?:${aliases.map(escapeRegExp).join("|")})\\s*(?::|-)?\\s*`, "i");
    const configuredInsight = sentenceCase(sanitizeExecutiveText(rawInsight.replace(prefix, "")));
    const insight =
      configuredInsight && !isTechnicalMetadataText(configuredInsight)
        ? configuredInsight
        : platformNarrativeFromSources(platform, sources);
    if (!insight || isTechnicalMetadataText(insight)) return [];
    return [{ platform: platformLabel(platform), insight, count }];
  });
}

function platformNarrativeFromSources(platform: string, sources: ExecutivePdfSource[]): string {
  const captions = semanticUnique(
    sources
      .filter((source) => source.platform.toLocaleLowerCase("id-ID") === platform)
      .map((source) => sanitizeExecutiveText(source.caption ?? ""))
      .filter((value) => value.length >= 30 && !isTechnicalMetadataText(value))
      .map((value) => limitWords(firstSentence(value), 34)),
    [],
    2,
  );
  if (captions.length === 0) return "";
  return `Materi yang tersedia menyoroti ${captions.join(" Sementara itu, ")}`;
}

function firstSentence(value: string): string {
  return value.split(/(?<=[.!?])\s+/).find((item) => item.trim().length >= 20) ?? value;
}

function platformAliases(platform: string) {
  if (platform === "twitter" || platform === "x") {
    return ["twitter/x", "x/twitter", "twitter", "x"];
  }
  if (platform === "tiktok") return ["tiktok", "tik tok"];
  if (platform === "instagram") return ["instagram", "ig"];
  if (platform === "news") return ["news", "berita"];
  return [platform];
}

function buildPriorityAction(actionValue: string, evidence: string[]): PriorityAction {
  const segments = actionValue
    .split("|")
    .map((item) => item.trim())
    .filter(Boolean);
  const explicitRationale = segments
    .find((item) => /^alasan\s*:/i.test(item))
    ?.replace(/^alasan\s*:\s*/i, "");
  const pipeLevel = segments.find((item) =>
    /^(?:HIGH|MEDIUM|LOW|TINGGI|SEDANG|RENDAH)$/i.test(item),
  );
  const actionSegment =
    segments.find(
      (item) =>
        !/^alasan\s*:/i.test(item) && !/^(?:HIGH|MEDIUM|LOW|TINGGI|SEDANG|RENDAH)$/i.test(item),
    ) ?? actionValue;
  const parsed = actionSegment.match(
    /^(?:(?:priority|prioritas)\s*\d+\s*[-:]?\s*)?(?:(HIGH|MEDIUM|LOW|TINGGI|SEDANG|RENDAH)\s*[-:]\s*)?(.+)$/i,
  );
  const rawLevel = (parsed?.[1] || pipeLevel || "").toUpperCase();
  const level =
    rawLevel === "HIGH" || rawLevel === "TINGGI"
      ? "HIGH"
      : rawLevel === "MEDIUM" || rawLevel === "SEDANG"
        ? "MEDIUM"
        : rawLevel === "LOW" || rawLevel === "RENDAH"
          ? "LOW"
          : null;
  const action = sanitizeExecutiveText(parsed?.[2] ?? actionValue);
  const ranked = evidence
    .map((candidate) => ({ candidate, score: semanticSimilarity(action, candidate) }))
    .sort((left, right) => right.score - left.score);
  const rationale =
    sanitizeExecutiveText(explicitRationale ?? "") ||
    (ranked[0] && ranked[0].score >= 0.06 ? ranked[0].candidate : "");
  return { action, rationale: limitWords(rationale, 75), level };
}

function semanticUnique(values: string[], blocked: string[], maximum: number) {
  const selected: string[] = [];
  for (const rawValue of values) {
    const value = sanitizeExecutiveText(rawValue);
    if (!value || isTechnicalMetadataText(value)) continue;
    if ([...blocked, ...selected].some((existing) => semanticSimilarity(value, existing) >= 0.62)) {
      continue;
    }
    selected.push(value);
    if (selected.length >= maximum) break;
  }
  return selected;
}

function semanticSimilarity(left: string, right: string) {
  const leftTokens = semanticTokens(left);
  const rightTokens = semanticTokens(right);
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;
  const intersection = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  return intersection / Math.min(leftTokens.size, rightTokens.size);
}

function semanticTokens(value: string) {
  const stopWords = new Set([
    "yang",
    "dan",
    "atau",
    "dari",
    "pada",
    "untuk",
    "dengan",
    "dalam",
    "terhadap",
    "sebagai",
    "menjadi",
    "ini",
    "itu",
    "akan",
    "agar",
    "lebih",
  ]);
  return new Set(
    normalizeComparison(value)
      .split(" ")
      .map((token) => token.replace(/^(?:meng|meny|men|mem|ber|ter)/, ""))
      .map((token) => token.replace(/(?:kan|nya|an)$/g, ""))
      .filter((token) => token.length >= 3 && !stopWords.has(token)),
  );
}

function normalizeComparison(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("id-ID")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sentenceCase(value: string) {
  return value ? `${value.charAt(0).toLocaleUpperCase("id-ID")}${value.slice(1)}` : value;
}

function isTechnicalMetadataText(value: string) {
  return /\b(?:confidence(?:\s+(?:score|level))?|assessment\s+confidence|data\s+(?:completeness|coverage\s+status|availability|limitation)|partial\s+(?:status|metrics?)|missing\s+metrics?|unavailable\s+metrics?|scrap(?:er|ing)(?:\s+status)?|crawler|engine(?:\s+status)?|provider(?:\s+status)?|api(?:\s+status)?|endpoint|database|job\s+ids?|internal\s+(?:score|ranking)|quality\s+score|pipeline(?:\s+duration)?|ranking|candidate\s+count|filtering\s+statistics|what\s+to\s+watch|frontend|backend|gateway|routing|route|token|kuota|http\s*\d+|latency|timeout|retry|fallback|validator|validasi\s+(?:teknis|data|sistem)|status\s+sistem|waktu\s+pemrosesan|proses\s+internal|siklus\s+eksekusi|worker|queue|cron|cache|hydration|deterministic)\b/i.test(
    value,
  );
}

function countPlatforms(sources: ExecutivePdfSource[]) {
  const counts = new Map<string, number>();
  for (const source of sources) {
    const platform = sanitizeExecutiveText(source.platform).toLowerCase();
    if (!platform) continue;
    counts.set(platform, (counts.get(platform) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([platform, count]) => ({ platform, count }))
    .sort((left, right) => right.count - left.count || left.platform.localeCompare(right.platform));
}

function platformLabel(value: string) {
  if (value === "twitter" || value === "x") return "X / Twitter";
  if (value === "tiktok") return "TikTok";
  if (value === "instagram") return "Instagram";
  if (value === "news") return "Berita";
  return value.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function sourceStanceLabel(value: string | null | undefined) {
  const normalized = (value ?? "")
    .trim()
    .toLocaleLowerCase("id-ID")
    .replace(/[\s_-]+/g, " ");
  if (["pro", "positive", "positif", "support", "mendukung"].includes(normalized)) return "PRO";
  if (["kontra", "contra", "negative", "negatif", "oppose", "menolak"].includes(normalized)) {
    return "KONTRA";
  }
  if (["netral", "neutral"].includes(normalized)) return "NETRAL";
  return "BELUM DINILAI";
}

function safeSourceUrl(value: string) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return encodeURI(parsed.toString());
  } catch {
    return null;
  }
}

function appendixText(value: string | null | undefined) {
  return sanitizeExecutiveText(
    (value ?? "")
      .replace(/&nbsp;|&#160;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;|&#34;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">"),
  );
}

function appendixLabel(value: string | null | undefined) {
  return (value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[\u200B-\u200D\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function classificationLabel(value: ExecutivePdfInput["classification"]) {
  if (value === "PUBLIC") return "PUBLIK";
  if (value === "INTERNAL") return "INTERNAL";
  return "RAHASIA";
}

function priorityLevelLabel(value: PriorityAction["level"]) {
  if (value === "HIGH") return "TINGGI";
  if (value === "MEDIUM") return "SEDANG";
  if (value === "LOW") return "RENDAH";
  return "";
}

function formatDate(value: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Tanggal tidak tercatat";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(parsed);
}

function firstAvailable(...values: Array<string | undefined>) {
  for (const value of values) {
    const cleaned = sanitizeExecutiveText(value ?? "");
    if (cleaned && !isTechnicalMetadataText(cleaned)) return cleaned;
  }
  return "";
}

function cleanItems(values: string[], maximum: number) {
  return uniqueStrings(
    values
      .flatMap((value) => narrativeItems(value))
      .map(sanitizeExecutiveText)
      .filter((value) => value && !isTechnicalMetadataText(value)),
  ).slice(0, maximum);
}

function editorialCandidates(values: string[], maximum: number): string[] {
  const candidates = values.flatMap((raw) => {
    if (!raw.trim() || hasInternalExportMarkers(raw)) {
      return [];
    }
    return narrativeItems(raw).flatMap((item) =>
      item
        .split(/(?<=[.!?])\s+/)
        .map(sanitizeExecutiveText)
        .filter((value) => value.length >= 28 && !isTechnicalMetadataText(value))
        .map((value) => limitWords(value, 85)),
    );
  });
  return semanticUnique(candidates, [], maximum);
}

function hasInternalExportMarkers(value: string): boolean {
  return /https?:\/\/|\b(?:[a-z0-9-]+\.)+(?:com|id|net|org|co)(?:\/\S*)?|\bSOURCE\s*\d+|\bconfidence\b|HASIL_PRO_KONTRA|hasil\s+scraping/i.test(
    value,
  );
}

function isNonSubstantiveAction(value: string): boolean {
  return (
    isTechnicalMetadataText(value) ||
    /\b(?:review\s+manual|data\s+terstruktur|hasil_pro_kontra|scrap(?:er|ing)|crawler|engine|api|endpoint|database|job\s*id|pipeline|ranking|jadwalkan\s+pemantauan\s+ulang|bandingkan\s+perubahan\s+komentar|kerangka\s+respons\s+komunikasi|telaah\s+(?:terhadap\s+)?komentar|komentar\s+(?:netral|pro|kontra)|jaga\s+koordinasi\s+internal|interpretasi\s+percakapan|tidak\s+melampaui\s+bukti|respons\s+tidak\s+berlebihan)\b/i.test(
      value,
    )
  );
}

function corpusActionEvidence(
  report: ExecutivePdfInput,
  issue: string,
  analysisEvidence: string[],
): string[] {
  const sourceEvidence = [...report.sources]
    .sort((left, right) => sourceEngagementScore(right) - sourceEngagementScore(left))
    .flatMap((source) => [source.summary ?? "", source.caption ?? ""]);
  return semanticUnique(
    [...analysisEvidence, ...sourceEvidence]
      .flatMap((value) => executiveParagraphs(value, 2, 90))
      .filter(
        (value) =>
          value.length >= 35 &&
          !isTechnicalSituationNote(value) &&
          !isGenericCorpusObservation(value) &&
          hasDecisionGrounding(value, issue),
      )
      .sort((left, right) => substantiveEvidenceScore(right) - substantiveEvidenceScore(left)),
    [],
    12,
  );
}

function isGroundedDecisionAction(value: string, issue: string, evidence: string[]): boolean {
  const actionTokens = decisionGroundingTokens(value);
  if (actionTokens.size === 0) return false;
  const corpusTokens = decisionGroundingTokens([issue, ...evidence].join(" "));
  return [...actionTokens].some((token) => corpusTokens.has(token));
}

function hasDecisionGrounding(value: string, issue: string): boolean {
  const valueTokens = decisionGroundingTokens(value);
  const issueTokens = decisionGroundingTokens(issue);
  if ([...valueTokens].some((token) => issueTokens.has(token))) return true;
  return substantiveEvidenceScore(value) > 0;
}

function decisionGroundingTokens(value: string): Set<string> {
  const generic = new Set([
    "analisis",
    "bukti",
    "data",
    "informasi",
    "internal",
    "isu",
    "komentar",
    "komunikasi",
    "koordinasi",
    "lapor",
    "media",
    "narasi",
    "netral",
    "opini",
    "platform",
    "publik",
    "respons",
    "sumber",
    "tindak",
    "utama",
  ]);
  return new Set([...semanticTokens(value)].filter((token) => !generic.has(token)));
}

function substantiveEvidenceScore(value: string): number {
  const matches = value.match(
    /\b(?:akuntabilitas|anggaran|ancaman|dampak|distribusi|dugaan|gangguan|harga|kebakaran|kebijakan|keluhan|keamanan|kesehatan|keracunan|kerusakan|kesenjangan|korban|kritik|kualitas|layanan|lingkungan|masalah|pelanggaran|pelaksanaan|penolakan|penyimpangan|program|risiko|sekolah|tanggung\s+jawab)\b/gi,
  );
  return matches?.length ?? 0;
}

function isGenericCorpusObservation(value: string): boolean {
  return /\b(?:percakapan\s+(?:publik\s+)?(?:masih\s+)?didominasi|posisi\s+netral|dukungan\s+eksplisit|kritik\s+muncul\s+dalam\s+jumlah|framing\s+substantif\s+belum|belum\s+ada\s+bukti\s+temporal|pola\s+percakapan\s+utama\s+masih\s+berkisar|materi\s+yang\s+tersedia\s+belum)\b/i.test(
    value,
  );
}

function fallbackPriorityActions(issue: string, evidence: string[]): string[] {
  const corpus = `${issue} ${evidence.join(" ")}`;

  if (hasCorpusTerms(corpus, ["keracunan", "korban", "kesehatan", "mual", "diare"])) {
    const program = hasCorpusTerms(corpus, ["mbg", "makan bergizi", "sppg"])
      ? "program MBG"
      : issue;
    const responsibleParties = hasCorpusTerms(corpus, ["bgn", "sppg"])
      ? "BGN, dinas kesehatan, dan pemerintah daerah terkait"
      : "dinas kesehatan dan pemerintah daerah terkait";
    return [
      `Perintahkan ${responsibleParties} menuntaskan pemeriksaan kasus dugaan keracunan dalam ${program}, termasuk penyebab, jumlah korban, dan unit pelaksana yang bertanggung jawab. | Alasan: Korpus memuat laporan keracunan, jumlah korban, serta dugaan tanggung jawab unit pelaksana.`,
      `Pastikan seluruh korban yang terdampak dugaan keracunan dalam ${program} memperoleh pemeriksaan dan pendampingan medis lanjutan. | Alasan: Korpus memuat laporan korban dengan gangguan kesehatan yang masih berlanjut setelah kejadian.`,
      `Audit kepatuhan keamanan pangan pada unit penyedia dan alur distribusi ${program}, lalu hentikan sementara layanan yang belum memenuhi standar sampai perbaikannya terverifikasi. | Alasan: Korpus menunjukkan kejadian pada penerima manfaat di sekolah dan menyoroti tanggung jawab penyedia makanan.`,
    ];
  }

  if (
    hasCorpusTerms(corpus, [
      "karhutla",
      "kebakaran",
      "titik api",
      "asap",
      "banjir",
      "longsor",
      "bencana",
    ])
  ) {
    return [
      `Prioritaskan pengerahan sumber daya lapangan ke wilayah yang paling terdampak ${issue}, disertai target pengendalian yang jelas untuk setiap lokasi.`,
      `Pastikan perlindungan warga terdampak ${issue} melalui layanan kesehatan, dukungan evakuasi, dan pemenuhan kebutuhan dasar sesuai kondisi lapangan.`,
      `Tindaklanjuti penyebab dan pihak yang bertanggung jawab atas ${issue}, termasuk penegakan aturan serta pencegahan agar kejadian serupa tidak berulang.`,
    ];
  }

  if (
    hasCorpusTerms(corpus, [
      "korupsi",
      "penyimpangan",
      "anggaran",
      "pengadaan",
      "suap",
      "gratifikasi",
    ])
  ) {
    return [
      `Lakukan pemeriksaan atas penggunaan anggaran dan keputusan yang dipersoalkan dalam isu ${issue}, dengan prioritas pada transaksi, pelaksana, dan penerima manfaat yang disebut dalam korpus.`,
      `Hentikan sementara kegiatan yang terindikasi menyimpang sampai akuntabilitas pihak terkait dan dasar keputusannya dapat dipastikan.`,
      `Sampaikan hasil pemeriksaan, langkah koreksi, dan penanggung jawab tindak lanjut secara terbuka untuk menjawab persoalan utama ${issue}.`,
    ];
  }

  if (hasCorpusTerms(corpus, ["harga", "pasokan", "kelangkaan", "pangan", "inflasi"])) {
    return [
      `Pastikan ketersediaan pasokan dan keterjangkauan harga pada komoditas yang paling terdampak dalam isu ${issue}.`,
      `Koordinasikan intervensi distribusi pada wilayah dan kelompok yang paling terdampak, dengan sasaran waktu dan penanggung jawab yang jelas.`,
      `Umumkan langkah stabilisasi beserta indikator hasilnya agar masyarakat memperoleh kepastian atas penanganan ${issue}.`,
    ];
  }

  return [
    `Tetapkan penanggung jawab dan tenggat penyelesaian untuk persoalan utama ${issue} yang teridentifikasi dalam korpus.`,
    `Ambil langkah korektif pada aktor, lokasi, atau layanan yang paling terdampak oleh ${issue}, sesuai fakta yang tersedia.`,
    `Sampaikan keputusan, alasan, dan perkembangan penanganan ${issue} kepada kelompok yang terdampak secara langsung.`,
  ];
}

function hasCorpusTerms(value: string, terms: string[]): boolean {
  const normalized = normalizeComparison(value);
  return terms.some((term) => normalized.includes(normalizeComparison(term)));
}

function narrativeItems(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === "string");
      }
    } catch {
      // Malformed model output is cleaned as prose below.
    }
  }
  return trimmed
    .split(/\n+/)
    .map((item) => item.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);
}

export function sanitizeExecutiveText(value: string): string {
  const cleaned = value
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\[([^\]]+)]\(https?:\/\/[^)]+\)/gi, "$1")
    .replace(/(?:link\s+postingan|url|tautan)\s*:\s*https?:\/\/\S+/gi, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\b(?:[a-z0-9-]+\.)+(?:com|id|net|org|co)(?:\/[^\s)]*)?/gi, "")
    .replace(/\bSOURCE\s*\d+(?:\s*[-\u2013]\s*\d+)?\b/gi, "")
    .replace(/\b(?:source\s+(?:text|data)|sumber\s+data)\b/gi, "data")
    .replace(/\b(?:N\/?A|TBD|Unknown|null|undefined)\b/gi, "")
    .replace(/\bWhat\s+to\s+Watch\b/gi, "")
    .replace(/\bGunakan\s+HASIL_PRO_KONTRA\b[^.!?]*(?:[.!?]|$)/gi, "")
    .replace(/\b(?:analisis|temuan)\s+AI\b/gi, "analisis")
    .replace(/\bPenilaian\s+AI\s*:/gi, "Pembacaan:")
    .replace(/\bhasil\s+scraping\b/gi, "hasil pemantauan")
    .replace(/\bpost\b/gi, "postingan")
    .replace(/[;,]?\s*confidence\b[^.!?]*(?:[.!?]|$)/gi, ".")
    .replace(/\bDasar\s*(?:data)?\s*[,;:]?\s*(?=[.!?]|$)/gi, "")
    .replace(/\b(?:dari|berdasarkan)\s*:\s*/gi, "")
    // These are unverified social display names from the source corpus, not
    // decision-relevant actors. They must not leak into a leadership brief.
    .replace(/@?_?bangkumiso8\b/gi, "")
    .replace(/\b(?:Mang\s+Doel(?:\s+Doel)?|Bang\s+Kumis)\b/gi, "")
    .replace(/\(\s*[:;,]?\s*\)/g, "")
    .replace(/\(\s*:\s*/g, "")
    .replace(/\(\s*,\s*/g, "(")
    .replace(/,\s*\)/g, ")")
    .replace(/^\s*(?:\[|])\s*$/gm, "")
    .replace(/^\s*["']|["'],?\s*$/gm, "")
    .replace(/\[|]/g, "")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/(?:^|\s)[,;:]+(?=\s|$)/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\n\s+/g, "\n")
    .trim();
  const editorial = cleaned
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !isTechnicalMetadataText(sentence))
    .join(" ")
    .replace(/\.{2,}/g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();
  return isTechnicalMetadataText(editorial) ? "" : editorial;
}

function uniqueStrings(values: string[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.toLocaleLowerCase("id-ID").replace(/\s+/g, " ").trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function limitWords(value: string, maximum: number) {
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length <= maximum) return value;
  const completeSentences = value
    .split(/(?<=[.!?])\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const selected: string[] = [];
  let used = 0;
  for (const sentence of completeSentences) {
    const count = sentence.split(/\s+/).filter(Boolean).length;
    if (used + count > maximum) break;
    selected.push(sentence);
    used += count;
  }
  if (selected.length > 0) return selected.join(" ");
  return `${words
    .slice(0, maximum)
    .join(" ")
    .replace(/[.;,:]+$/g, "")}...`;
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
  private readonly margin = 56.7;
  private readonly contentWidth = this.pageWidth - this.margin * 2;
  private readonly minimumY = 54;
  private pages: string[][] = [[]];
  private links: Array<
    Array<{ x: number; y: number; width: number; height: number; url: string }>
  > = [[]];
  private y = 780;
  private readonly title: string;
  private classification = "RAHASIA";

  constructor(title: string) {
    this.title = title;
  }

  executivePage(input: {
    issue: string;
    period: string;
    reportDate: string;
    coverage: string;
    classification: string;
  }) {
    this.classification = input.classification;
    this.rect(0, 0, this.pageWidth, this.pageHeight, "0.035 0.12 0.20");
    this.centeredTextAt("O.M.E.G.A. | OSINT INTELLIGENCE", 670, 10.5, true, "0.10 0.67 0.91");
    this.centeredTextAt("LAPORAN OSINT", 610, 28, true, "1 1 1");
    this.y = 568;
    this.coverIssue(input.issue);
    this.rect((this.pageWidth - 300) / 2, this.y - 2, 300, 2, "0.10 0.67 0.91");
    this.y -= 34;
    this.centeredParagraph(this.title, 11, false, "0.84 0.89 0.93", 16, 430);
    this.y -= 20;
    this.coverMetadata("PERIODE DATA", input.period, 70, 282, 145);
    this.coverMetadata("TANGGAL LAPORAN", input.reportDate, 225, 282, 145);
    this.coverMetadata("CAKUPAN", input.coverage, 380, 282, 145);
    this.centeredTextAt(input.classification, 125, 9, true, "0.90 0.71 0.16");
    this.centeredTextAt(
      "Dokumen analitis berbasis sumber terbuka",
      98,
      8.2,
      false,
      "0.72 0.80 0.86",
    );
  }

  reportProfilePage(input: {
    issue: string;
    formatLabel: string;
    classification: string;
    period: string;
    reportDate: string;
    coverage: string;
    confidence: string;
    importantNote: string;
  }) {
    this.centeredLabelAt(
      "O.M.E.G.A. | OPEN-SOURCE MEDIA EXTRACTION & GRAPH ANALYTICS",
      760,
      10.2,
      false,
      "0.05 0.20 0.35",
    );
    this.centeredTextAt("LAPORAN OSINT & INTELIJEN EKSEKUTIF", 712, 19, true, "0.04 0.10 0.18");
    const subtitle = `${input.formatLabel} - ${input.issue}`.toLocaleUpperCase("id-ID");
    this.wrap(subtitle, 10.4, this.contentWidth - 36)
      .slice(0, 2)
      .forEach((line, index) =>
        this.centeredTextAt(line, 678 - index * 13, 10.4, false, "0.05 0.20 0.35"),
      );

    this.y = 635;
    this.profileTableHeader("Parameter", "Keterangan");
    this.profileTableRows([
      ["Klasifikasi", `${input.classification} - Produk analisis OSINT`],
      ["Kerangka", "O.M.E.G.A. - Open-source Media Extraction & Graph Analytics"],
      ["Objek pantauan", input.issue.toLocaleUpperCase("id-ID")],
      ["Periode data", input.period],
      ["Basis pemantauan", "Korpus OSINT multi-platform dari media sosial dan media daring."],
    ]);

    this.y -= 12;
    this.profileTableRows(
      [
        ["CAKUPAN", input.coverage],
        [
          "METODE",
          "Analisis OSINT atas korpus multi-platform; sintesis situasi, narasi, dampak, risiko, dan klasifikasi opini PRO/KONTRA/NETRAL bila tersedia.",
        ],
        ["KEYAKINAN", input.confidence],
        ["CATATAN PENTING", input.importantNote],
      ],
      true,
    );
  }

  sourceAppendix(sources: ExecutivePdfSource[]) {
    if (sources.length === 0) return;
    this.pageBreak();
    this.sourceAppendixHeading(sources.length);
    this.sourceTableHeader();
    sources.forEach((source, index) => this.sourceRow(source, index + 1));
  }

  pageBreak() {
    if (this.currentPage().length === 0) return;
    this.pages.push([]);
    this.links.push([]);
    this.y = 780;
  }

  section(section: ReportSection) {
    if (!hasSectionContent(section)) return;
    this.ensureSpace(section.actions?.length ? 145 : 88);
    this.rect(this.margin, this.y + 3, 4, 17, "0.80 0.61 0.12");
    this.textAt(
      section.title.toUpperCase(),
      this.margin + 13,
      this.y + 6,
      11,
      true,
      "0.06 0.10 0.16",
    );
    this.y -= 22;
    section.paragraphs?.forEach((item) => {
      this.paragraph(item, 9.6, false, "0.12 0.15 0.19", 14.5);
      this.y -= 6;
    });
    section.insights?.forEach((item, index) => this.insight(item, index + 1));
    section.platforms?.forEach((item) => this.platformInsight(item));
    if (section.risk) this.labeledAssessment("RISIKO", section.risk);
    if (section.implication) this.labeledAssessment("IMPLIKASI", section.implication);
    section.actions?.forEach((item, index) => this.action(index + 1, item));
    this.y -= 14;
  }

  toBlob() {
    const objects: string[] = [];
    objects.push("<< /Type /Catalog /Pages 2 0 R >>");
    const pageObjectStart = 5;
    const pageRefs = this.pages.map((_, index) => `${pageObjectStart + index * 2} 0 R`).join(" ");
    objects.push(`<< /Type /Pages /Kids [ ${pageRefs} ] /Count ${this.pages.length} >>`);
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");

    const annotationObjectStart = 5 + this.pages.length * 2;
    let nextAnnotationObjectId = annotationObjectStart;
    const annotationRefs = this.links.map((pageLinks) =>
      pageLinks.map(() => `${nextAnnotationObjectId++} 0 R`),
    );

    this.pages.forEach((operations, index) => {
      const pageObjectId = pageObjectStart + index * 2;
      const contentObjectId = pageObjectId + 1;
      const pageNumber = index + 1;
      const chrome = [
        ...(index === 0
          ? []
          : [
              "0.80 0.61 0.12 rg 56.7 817 481.88 1 re f",
              `0.20 0.24 0.29 rg BT /F2 7.5 Tf 56.7 822 Td (${pdfString("OMEGA | LAPORAN INTELIJEN EKSEKUTIF")}) Tj ET`,
            ]),
        `0.38 0.41 0.45 rg BT /F1 7.5 Tf 56.7 27 Td (${pdfString(`${this.classification} | Halaman ${pageNumber} dari ${this.pages.length}`)}) Tj ET`,
      ];
      const stream = [...operations, ...chrome].join("\n");
      const annots = annotationRefs[index]?.length
        ? ` /Annots [ ${annotationRefs[index]!.join(" ")} ]`
        : "";
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.pageWidth} ${this.pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjectId} 0 R${annots} >>`,
      );
      objects.push(`<< /Length ${byteLength(stream)} >>\nstream\n${stream}\nendstream`);
    });

    this.links.flat().forEach((link) => {
      objects.push(
        `<< /Type /Annot /Subtype /Link /Rect [${link.x.toFixed(2)} ${link.y.toFixed(2)} ${(link.x + link.width).toFixed(2)} ${(link.y + link.height).toFixed(2)}] /Border [0 0 0] /A << /S /URI /URI (${pdfString(link.url)}) >> >>`,
      );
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

  private metadataGrid(items: Array<[string, string]>) {
    const gap = 8;
    const width = (this.contentWidth - gap) / 2;
    const height = 46;
    items.forEach(([label, value], index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const x = this.margin + column * (width + gap);
      const y = this.y - row * (height + gap) - height;
      this.rect(x, y, width, height, "0.94 0.95 0.96", "0.84 0.86 0.88");
      this.textAt(label.toUpperCase(), x + 10, y + 29, 7.2, true, "0.43 0.46 0.50");
      const valueLines = this.wrap(value, 8.7, width - 20).slice(0, 2);
      valueLines.forEach((line, lineIndex) =>
        this.textAt(line, x + 10, y + 14 - lineIndex * 10, 8.7, true, "0.08 0.12 0.18"),
      );
    });
    this.y -= height * 2 + gap + 17;
  }

  private profileTableHeader(left: string, right: string) {
    const top = this.y;
    const height = 24;
    const labelWidth = 124;
    this.rect(this.margin, top - height, this.contentWidth, height, "0.03 0.25 0.39");
    this.rect(this.margin, top - height, this.contentWidth, 1.2, "0.10 0.67 0.91");
    this.line(
      this.margin + labelWidth,
      top - height,
      this.margin + labelWidth,
      top,
      "0.15 0.51 0.68",
      0.45,
    );
    this.labelAt(left, this.margin + 7, top - 16, 8.2, true, "1 0.84 0.40");
    this.labelAt(right, this.margin + labelWidth + 7, top - 16, 8.2, true, "1 0.84 0.40");
    this.y -= height;
  }

  private profileTableRows(rows: Array<[string, string]>, accentFirstRow = false) {
    const labelWidth = 124;
    rows.forEach(([label, value], index) => {
      const labelLines = this.wrapLabel(label, 8.2, labelWidth - 14).slice(0, 3);
      const valueLines = this.wrapLabel(value, 8.2, this.contentWidth - labelWidth - 16).slice(
        0,
        7,
      );
      const lineCount = Math.max(labelLines.length, valueLines.length, 1);
      const height = Math.max(30, 12 + lineCount * 11);
      const top = this.y;
      const bottom = top - height;
      const accent = accentFirstRow && index === 0;
      const fill = accent ? "0.03 0.25 0.39" : index % 2 === 0 ? "1 1 1" : "0.91 0.96 0.98";
      const stroke = accent ? "0.10 0.67 0.91" : "0.76 0.88 0.93";
      const labelColor = accent ? "1 0.84 0.40" : "0.05 0.12 0.22";
      const valueColor = accent ? "1 0.84 0.40" : "0.11 0.16 0.25";
      this.rect(this.margin, bottom, this.contentWidth, height, fill, stroke);
      this.line(this.margin + labelWidth, bottom, this.margin + labelWidth, top, stroke, 0.4);
      labelLines.forEach((line, lineIndex) =>
        this.labelAt(line, this.margin + 7, top - 17 - lineIndex * 11, 8.2, true, labelColor),
      );
      valueLines.forEach((line, lineIndex) =>
        this.labelAt(
          line,
          this.margin + labelWidth + 7,
          top - 17 - lineIndex * 11,
          8.2,
          false,
          valueColor,
        ),
      );
      this.y -= height;
    });
  }

  private coverMetadata(label: string, value: string, x: number, y: number, width: number) {
    this.rect(x, y, width, 66, "0.055 0.20 0.31", "0.13 0.38 0.52");
    this.centeredTextAt(label, y + 45, 7.3, true, "0.74 0.84 0.90", x, width);
    this.wrap(value, 8.2, width - 20)
      .slice(0, 3)
      .forEach((line, index) =>
        this.centeredTextAt(line, y + 28 - index * 10, 8.2, false, "1 1 1", x, width),
      );
  }

  private coverIssue(value: string) {
    const normalized = normalizePdfText(value).toLocaleUpperCase("id-ID");
    const size = normalized.length <= 28 ? 24 : normalized.length <= 55 ? 21 : 18;
    this.centeredParagraph(normalized, size, true, "1 1 1", size + 5, 430);
  }

  private centeredParagraph(
    value: string,
    size: number,
    bold: boolean,
    color: string,
    lineHeight: number,
    width: number,
  ) {
    const lines = this.wrap(value, size, width);
    for (const line of lines) {
      this.centeredTextAt(line, this.y, size, bold, color);
      this.y -= lineHeight;
    }
  }

  private centeredTextAt(
    value: string,
    y: number,
    size: number,
    bold: boolean,
    color: string,
    containerX = 0,
    containerWidth = this.pageWidth,
  ) {
    const textWidth = this.estimatedTextWidth(value, size, bold);
    const x = containerX + Math.max(0, (containerWidth - textWidth) / 2);
    this.textAt(value, x, y, size, bold, color);
  }

  private centeredLabelAt(
    value: string,
    y: number,
    size: number,
    bold: boolean,
    color: string,
    containerX = 0,
    containerWidth = this.pageWidth,
  ) {
    const textWidth = this.estimatedLabelWidth(value, size, bold);
    const x = containerX + Math.max(0, (containerWidth - textWidth) / 2);
    this.labelAt(value, x, y, size, bold, color);
  }

  private estimatedTextWidth(value: string, size: number, bold: boolean) {
    const normalized = normalizePdfText(value);
    const units = [...normalized].reduce((total, character) => {
      if (character === " ") return total + 0.28;
      if (/[ilI1|.,:;]/.test(character)) return total + 0.27;
      if (/[mwMW@%]/.test(character)) return total + 0.82;
      if (/[A-Z0-9]/.test(character)) return total + 0.61;
      return total + 0.5;
    }, 0);
    return units * size * (bold ? 1.03 : 1);
  }

  private estimatedLabelWidth(value: string, size: number, bold: boolean) {
    const normalized = normalizePdfLabel(value);
    const units = [...normalized].reduce((total, character) => {
      if (character === " ") return total + 0.28;
      if (/[ilI1|.,:;]/.test(character)) return total + 0.27;
      if (/[mwMW@%]/.test(character)) return total + 0.82;
      if (/[A-Z0-9]/.test(character)) return total + 0.61;
      return total + 0.5;
    }, 0);
    return units * size * (bold ? 1.03 : 1);
  }

  private sourceAppendixHeading(sourceCount: number) {
    this.labelAt("A. LAMPIRAN SUMBER LENGKAP", this.margin, this.y, 16, true, "0.04 0.10 0.18");
    this.y -= 29;
    this.labelAt(
      `${sourceCount} materi yang menjadi dasar laporan, dilengkapi tautan ke sumber asli.`,
      this.margin,
      this.y,
      8.3,
      false,
      "0.34 0.39 0.45",
    );
    this.y -= 20;
  }

  private sourceTableHeader() {
    const top = this.y;
    const height = 25;
    const columns = this.sourceTableColumns();
    this.rect(this.margin, top - height, this.contentWidth, height, "0.03 0.25 0.39");
    this.rect(this.margin, top - height, this.contentWidth, 1.3, "0.10 0.67 0.91");
    const labels = ["No", "Kanal", "Akun/Media", "Sikap", "Ringkasan", "Sumber"];
    labels.forEach((label, index) =>
      this.labelAt(label, columns[index]!.x + 6, top - 16, 7.3, true, "1 1 1"),
    );
    for (const column of columns.slice(1)) {
      this.line(column.x, top - height, column.x, top, "0.15 0.51 0.68", 0.45);
    }
    this.y -= height;
  }

  private sourceRow(source: ExecutivePdfSource, index: number) {
    const columns = this.sourceTableColumns();
    const author = appendixLabel(source.author) || "Akun tidak tersedia";
    const rawSummary =
      source.summary?.trim() || source.caption?.trim() || source.query?.trim() || "";
    const summary = limitWords(appendixText(rawSummary), 42);
    const authorLines = this.wrapLabel(author, 7.1, columns[2]!.width - 12).slice(0, 3);
    const stanceLines = this.wrapLabel(
      sourceStanceLabel(source.stance),
      6.6,
      columns[3]!.width - 12,
    ).slice(0, 2);
    const summaryLines = this.wrapAppendix(
      summary || "Ringkasan tidak tersedia",
      7.15,
      columns[4]!.width - 12,
    ).slice(0, 5);
    const lineCount = Math.max(authorLines.length, stanceLines.length, summaryLines.length, 2);
    const height = Math.max(34, 13 + lineCount * 9.2);

    if (this.y - height < this.minimumY + 5) {
      this.pageBreak();
      this.sourceTableHeader();
    }

    const top = this.y;
    const bottom = top - height;
    const fill = index % 2 === 0 ? "0.91 0.96 0.98" : "1 1 1";
    this.rect(this.margin, bottom, this.contentWidth, height, fill, "0.78 0.88 0.92");
    for (const column of columns.slice(1)) {
      this.line(column.x, bottom, column.x, top, "0.78 0.88 0.92", 0.4);
    }
    this.textAt(String(index), columns[0]!.x + 6, top - 14, 7.1, false, "0.12 0.18 0.27");
    this.labelAt(
      platformLabel(source.platform.toLocaleLowerCase("id-ID")),
      columns[1]!.x + 6,
      top - 14,
      7.05,
      false,
      "0.12 0.18 0.27",
    );
    authorLines.forEach((line, lineIndex) =>
      this.labelAt(
        line,
        columns[2]!.x + 6,
        top - 14 - lineIndex * 9.2,
        7.1,
        false,
        "0.12 0.18 0.27",
      ),
    );
    stanceLines.forEach((line, lineIndex) =>
      this.textAt(line, columns[3]!.x + 6, top - 14 - lineIndex * 9.2, 6.6, true, "0.12 0.18 0.27"),
    );
    summaryLines.forEach((line, lineIndex) =>
      this.labelAt(
        line,
        columns[4]!.x + 6,
        top - 14 - lineIndex * 9.2,
        7.15,
        false,
        "0.12 0.18 0.27",
      ),
    );

    const sourceUrl = safeSourceUrl(source.url);
    const sourceLabel = sourceUrl ? "Buka sumber" : "Tidak tersedia";
    const sourceColor = sourceUrl ? "0.72 0.42 0.04" : "0.45 0.48 0.52";
    this.labelAt(sourceLabel, columns[5]!.x + 6, top - 14, 6.75, Boolean(sourceUrl), sourceColor);
    if (sourceUrl) {
      this.linkAt(columns[5]!.x + 4, top - 18, columns[5]!.width - 8, 13, sourceUrl);
    }
    this.y -= height;
  }

  private sourceTableColumns() {
    const widths = [26, 64, 92, 70, 175, this.contentWidth - 427];
    let x = this.margin;
    return widths.map((width) => {
      const column = { x, width };
      x += width;
      return column;
    });
  }

  private action(index: number, value: PriorityAction) {
    const actionLines = this.wrap(value.action, 9.2, this.contentWidth - 125);
    const rationaleLines = value.rationale
      ? this.wrap(value.rationale, 8.4, this.contentWidth - 125)
      : [];
    const height = Math.max(
      70,
      40 +
        actionLines.length * 12 +
        (rationaleLines.length > 0 ? 18 + rationaleLines.length * 11 : 0),
    );
    this.ensureSpace(height + 8);
    const top = this.y;
    this.rect(
      this.margin,
      top - height + 8,
      this.contentWidth,
      height,
      "0.955 0.96 0.965",
      "0.84 0.86 0.88",
    );
    this.textAt(
      `PRIORITAS ${String(index).padStart(2, "0")}`,
      this.margin + 12,
      top - 12,
      7.6,
      true,
      "0.61 0.45 0.08",
    );
    if (value.level) {
      this.textAt(
        priorityLevelLabel(value.level),
        this.margin + 12,
        top - 27,
        7.3,
        true,
        "0.20 0.24 0.29",
      );
    }
    this.textAt("TINDAKAN", this.margin + 104, top - 12, 7.6, true, "0.43 0.46 0.50");
    actionLines.forEach((line, lineIndex) =>
      this.textAt(line, this.margin + 104, top - 27 - lineIndex * 12, 9.2, false, "0.10 0.13 0.17"),
    );
    if (rationaleLines.length > 0) {
      const rationaleY = top - 35 - actionLines.length * 12;
      this.textAt("ALASAN", this.margin + 12, rationaleY, 7.4, true, "0.43 0.46 0.50");
      rationaleLines.forEach((line, lineIndex) =>
        this.textAt(
          line,
          this.margin + 104,
          rationaleY - lineIndex * 11,
          8.4,
          false,
          "0.32 0.35 0.39",
        ),
      );
    }
    this.y -= height + 8;
  }

  private insight(value: ExecutiveInsight, number: number) {
    const headlineLines = this.wrap(value.headline, 9.5, this.contentWidth - 38);
    const detailLines = value.detail ? this.wrap(value.detail, 8.7, this.contentWidth - 38) : [];
    const height = Math.max(27, headlineLines.length * 12 + detailLines.length * 11 + 8);
    this.ensureSpace(height + 6);
    this.rect(this.margin, this.y - 7, 22, 21, "0.06 0.10 0.16");
    this.textAt(String(number).padStart(2, "0"), this.margin + 5, this.y, 7.6, true, "1 1 1");
    headlineLines.forEach((line, index) =>
      this.textAt(line, this.margin + 35, this.y - index * 12, 9.5, true, "0.10 0.13 0.17"),
    );
    const detailY = this.y - headlineLines.length * 12 - 1;
    detailLines.forEach((line, index) =>
      this.textAt(line, this.margin + 35, detailY - index * 11, 8.7, false, "0.38 0.41 0.45"),
    );
    this.y -= height + 5;
  }

  private platformInsight(value: PlatformInsight) {
    const lines = this.wrap(value.insight, 9.2, this.contentWidth - 116);
    const height = Math.max(38, lines.length * 12 + 14);
    this.ensureSpace(height + 5);
    this.textAt(value.platform.toUpperCase(), this.margin, this.y, 8.2, true, "0.10 0.13 0.17");
    this.textAt(`${value.count} materi`, this.margin, this.y - 13, 7.3, false, "0.45 0.48 0.52");
    lines.forEach((line, index) =>
      this.textAt(line, this.margin + 105, this.y - index * 12, 9.2, false, "0.15 0.18 0.22"),
    );
    this.rect(this.margin, this.y - height + 7, this.contentWidth, 0.5, "0.87 0.88 0.90");
    this.y -= height + 4;
  }

  private labeledAssessment(label: string, value: string) {
    const lines = this.wrap(value, 9.2, this.contentWidth - 105);
    const height = Math.max(42, lines.length * 13 + 15);
    this.ensureSpace(height + 7);
    this.rect(this.margin, this.y - height + 8, this.contentWidth, height, "0.955 0.96 0.965");
    this.textAt(label, this.margin + 12, this.y - 13, 7.8, true, "0.61 0.45 0.08");
    lines.forEach((line, index) =>
      this.textAt(line, this.margin + 94, this.y - 13 - index * 13, 9.2, false, "0.12 0.15 0.19"),
    );
    this.y -= height + 7;
  }

  private watchItem(value: string) {
    const lines = this.wrap(value, 9.2, this.contentWidth - 24);
    this.ensureSpace(lines.length * 13 + 8);
    this.rect(this.margin + 2, this.y + 2, 5, 5, "0.80 0.61 0.12");
    lines.forEach((line, index) =>
      this.textAt(line, this.margin + 18, this.y - index * 13, 9.2, false, "0.15 0.18 0.22"),
    );
    this.y -= lines.length * 13 + 8;
  }

  private callout(label: string, value: string) {
    const lines = this.wrap(value, 8.8, this.contentWidth - 24).slice(0, 3);
    const height = 35 + lines.length * 11;
    this.ensureSpace(height + 6);
    this.rect(
      this.margin,
      this.y - height + 8,
      this.contentWidth,
      height,
      "0.98 0.95 0.86",
      "0.80 0.61 0.12",
    );
    this.textAt(label.toUpperCase(), this.margin + 12, this.y - 10, 7.4, true, "0.49 0.36 0.06");
    lines.forEach((line, index) =>
      this.textAt(line, this.margin + 12, this.y - 25 - index * 11, 8.8, false, "0.15 0.16 0.17"),
    );
    this.y -= height + 5;
  }

  private paragraph(value: string, size: number, bold: boolean, color: string, lineHeight: number) {
    const lines = this.wrap(value, size, this.contentWidth);
    this.ensureSpace(Math.min(lines.length, 2) * lineHeight + 8);
    for (const line of lines) {
      this.ensureSpace(lineHeight + 2);
      this.textAt(line, this.margin, this.y, size, bold, color);
      this.y -= lineHeight;
    }
  }

  private wrap(value: string, size: number, width: number) {
    return this.wrapNormalized(normalizePdfText(value), size, width);
  }

  private wrapLabel(value: string, size: number, width: number) {
    return this.wrapNormalized(normalizePdfLabel(value), size, width);
  }

  private wrapAppendix(value: string, size: number, width: number) {
    return this.wrapNormalized(normalizePdfText(value), size, width, 0.64);
  }

  private wrapNormalized(value: string, size: number, width: number, widthFactor = 0.51) {
    const words = value.split(/\s+/).filter(Boolean);
    const maximum = Math.max(12, Math.floor(width / (size * widthFactor)));
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      if (word.length > maximum) {
        if (line) lines.push(line);
        for (let offset = 0; offset < word.length; offset += maximum) {
          lines.push(word.slice(offset, offset + maximum));
        }
        line = "";
        continue;
      }
      const next = line ? `${line} ${word}` : word;
      if (next.length > maximum && line) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
    return lines.length > 0 ? lines : [""];
  }

  private ensureSpace(required: number) {
    if (this.y - required < this.minimumY) this.pageBreak();
  }

  private currentPage() {
    return this.pages[this.pages.length - 1]!;
  }

  private linkAt(x: number, y: number, width: number, height: number, url: string) {
    this.links[this.links.length - 1]!.push({ x, y, width, height, url });
  }

  private line(x1: number, y1: number, x2: number, y2: number, color: string, width: number) {
    this.currentPage().push(
      `${color} RG ${width.toFixed(2)} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`,
    );
  }

  private rect(x: number, y: number, width: number, height: number, fill: string, stroke?: string) {
    this.currentPage().push(
      `${fill} rg ${stroke ? `${stroke} RG 0.5 w ` : ""}${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re ${stroke ? "B" : "f"}`,
    );
  }

  private textAt(value: string, x: number, y: number, size: number, bold: boolean, color: string) {
    this.currentPage().push(
      `${color} rg BT /${bold ? "F2" : "F1"} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${pdfString(normalizePdfText(value))}) Tj ET`,
    );
  }

  private labelAt(value: string, x: number, y: number, size: number, bold: boolean, color: string) {
    this.currentPage().push(
      `${color} rg BT /${bold ? "F2" : "F1"} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${pdfString(normalizePdfLabel(value))}) Tj ET`,
    );
  }
}

function normalizePdfText(value: string) {
  return sanitizeExecutiveText(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizePdfLabel(value: string) {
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
