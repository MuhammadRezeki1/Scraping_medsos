export interface ExecutivePdfSource {
  platform: string;
  query?: string;
  author?: string | null;
  caption?: string | null;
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
  proContra?:
    | {
        proCount: number;
        kontraCount: number;
        neutralCount: number;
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
  const availableComments = report.sources.reduce(
    (total, source) =>
      total +
      (Array.isArray(source.topComments)
        ? source.topComments.filter((comment) => Number(comment.likes) > 0).length
        : 0),
    0,
  );
  const coverageCount = Math.max(report.sourceCount, report.sources.length);
  const coverage =
    platformCounts.length > 0
      ? `${coverageCount} entri | ${platformCounts.length} platform | ${availableComments} komentar tersedia`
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
        report.impactAssessment ?? "",
        report.threatAssessment ?? "",
        ...report.findings,
        ...report.issues,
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
  const requestedActions = cleanItems(report.priorityActions ?? report.recommendations, 8).filter(
    (item) => !isNonSubstantiveAction(item),
  );
  const actionTexts = semanticUnique(
    requestedActions.length > 0 ? requestedActions : fallbackPriorityActions(issue),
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

  const document = new PdfDocument(sanitizeExecutiveText(report.title) || issue);
  document.executivePage({
    issue,
    period: `Hingga ${reportDate}`,
    reportDate,
    coverage,
    classification: classificationLabel(report.classification),
  });

  document.pageBreak();
  document.section({
    title: "Ruang Lingkup Data",
    paragraphs: [
      `Laporan ini merangkum ${coverageCount} postingan lintas platform untuk isu ${issue}. Periode pemantauan mengikuti tanggal publikasi data yang tersimpan pada Schedule.`,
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
      { title: "Tindakan Prioritas", actions },
    ],
    [{ title: "Kesimpulan Eksekutif", paragraphs: conclusion }],
  ];

  for (const pageSections of pages) {
    const visible = pageSections.filter(hasSectionContent);
    if (visible.length === 0) continue;
    document.pageBreak();
    visible.forEach((section) => document.section(section));
  }

  return document.toBlob();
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
    firstAvailable(report.impactAssessment, report.situationOverview),
    1,
    100,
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
  return /\b(?:confidence(?:\s+(?:score|level))?|assessment\s+confidence|data\s+(?:completeness|coverage\s+status|availability|limitation)|partial\s+(?:status|metrics?)|missing\s+metrics?|unavailable\s+metrics?|scrap(?:er|ing)(?:\s+status)?|crawler|engine\s+status|provider\s+status|api(?:\s+status)?|endpoint|database|job\s+ids?|internal\s+(?:score|ranking)|quality\s+score|pipeline(?:\s+duration)?|ranking|candidate\s+count|filtering\s+statistics|what\s+to\s+watch)\b/i.test(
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
  return /\b(?:review\s+manual|data\s+terstruktur|hasil_pro_kontra|scrap(?:er|ing)|crawler|engine|api|endpoint|database|job\s*id|pipeline|ranking|jadwalkan\s+pemantauan\s+ulang|bandingkan\s+perubahan\s+komentar)\b/i.test(
    value,
  );
}

function fallbackPriorityActions(issue: string): string[] {
  return [
    `Sampaikan penjelasan faktual dan terkoordinasi mengenai perkembangan ${issue}.`,
    "Prioritaskan respons pada isu yang paling material dengan membedakan fakta terverifikasi, dugaan, dan persepsi publik.",
  ];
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
    .replace(/\b(?:sources?|sumber(?:\s+data)?)\b/gi, "data")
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

  sourceAppendix(platform: string, sources: ExecutivePdfSource[]) {
    if (sources.length === 0) return;
    this.pageBreak();
    this.section({
      title: `Lampiran Sumber - ${platform} (${sources.length} post)`,
      paragraphs: [
        "Daftar berikut memuat seluruh postingan yang digunakan dalam laporan Schedule ini.",
      ],
    });
    sources.forEach((source, index) => this.sourceRow(source, index + 1));
  }

  pageBreak() {
    if (this.currentPage().length === 0) return;
    this.pages.push([]);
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
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.pageWidth} ${this.pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjectId} 0 R >>`,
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

  private sourceRow(source: ExecutivePdfSource, index: number) {
    const author = sanitizeExecutiveText(source.author ?? "Akun tidak tersedia");
    const date = source.postedAt ? formatDate(source.postedAt) : "Tanggal tidak tersedia";
    const metrics = `V ${formatMetric(source.views)} | L ${formatMetric(source.likes)} | K ${formatMetric(source.comments)} | S ${formatMetric(source.shares)}`;
    const caption = limitWords(sanitizeExecutiveText(source.caption ?? source.query ?? ""), 34);
    const captionLines = this.wrap(caption || "Keterangan tidak tersedia", 7.4, 255).slice(0, 2);
    const height = Math.max(31, 15 + captionLines.length * 9);
    this.ensureSpace(height + 5);
    if (index % 2 === 0) {
      this.rect(this.margin, this.y - height + 7, this.contentWidth, height, "0.96 0.97 0.98");
    }
    this.textAt(String(index), this.margin + 4, this.y - 4, 7.1, true, "0.34 0.38 0.43");
    this.textAt(author || "-", this.margin + 26, this.y - 4, 7.5, true, "0.08 0.12 0.18");
    this.textAt(date, this.margin + 155, this.y - 4, 7, false, "0.40 0.44 0.49");
    this.textAt(metrics, this.margin + 270, this.y - 4, 6.8, false, "0.18 0.22 0.27");
    captionLines.forEach((line, lineIndex) =>
      this.textAt(
        line,
        this.margin + 26,
        this.y - 16 - lineIndex * 9,
        7.4,
        false,
        "0.28 0.32 0.37",
      ),
    );
    this.y -= height;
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
    const words = normalizePdfText(value).split(/\s+/).filter(Boolean);
    const maximum = Math.max(12, Math.floor(width / (size * 0.51)));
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
}

function normalizePdfText(value: string) {
  return sanitizeExecutiveText(value)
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
