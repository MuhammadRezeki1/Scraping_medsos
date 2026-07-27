"use client";

import { useMemo, useState } from "react";
import { ExternalLink, FileText } from "lucide-react";
import { Badge } from "../../../../../components/ui/badge";
import { Card, CardContent } from "../../../../../components/ui/card";
import { Pagination } from "../../../../../components/ui/pagination";
import { ReportCreateForm } from "../../ReportCreateForm";
import { useWorkspaceStore } from "../../../../../stores/workspace.store";
import { useScrapingBatchResults } from "../../../hooks/useReports";
import type { ReportFormValues } from "../../../schemas/report.schema";
import type {
  ReportAiAnalysis,
  ReportIntelligenceAnalysis,
  ScrapingJobReference,
} from "../../../types/report.types";
import { extractReportSources, type ReportSourceLink } from "../../../utils/report-sources";
import type { InvestigationItem } from "../../../../investigation/types/investigation.types";
import { InsightCarousel } from "../../../../../components/enterprise/InsightCarousel";

const SOURCE_PAGE_SIZE = 8;

interface ReportingStepProps {
  investigations: InvestigationItem[];
  isSubmitting: boolean;
  onSubmit: (values: ReportFormValues, sources: ReportSourceLink[]) => void;
  onBack: () => void;
  defaultInvestigationId: string;
  defaultTitle: string;
  defaultSummary: string;
  context: string;
  jobs: ScrapingJobReference[];
  analysis?: ReportAiAnalysis;
  intelligenceAnalysis?: ReportIntelligenceAnalysis;
}

export function ReportingStep({
  investigations,
  isSubmitting,
  onSubmit,
  onBack,
  defaultInvestigationId,
  defaultTitle,
  defaultSummary,
  context,
  jobs,
  analysis,
  intelligenceAnalysis,
}: ReportingStepProps) {
  const { activeWorkspaceId } = useWorkspaceStore();
  const [sourcePage, setSourcePage] = useState(1);
  const resultsQuery = useScrapingBatchResults(activeWorkspaceId, jobs);
  const sources = extractReportSources(resultsQuery.data);
  const platforms = Array.from(new Set(sources.map((source) => source.platform)));
  const sourceTotalPages = Math.max(1, Math.ceil(sources.length / SOURCE_PAGE_SIZE));
  const pagedSources = useMemo(
    () =>
      sources.slice(
        (Math.min(sourcePage, sourceTotalPages) - 1) * SOURCE_PAGE_SIZE,
        Math.min(sourcePage, sourceTotalPages) * SOURCE_PAGE_SIZE,
      ),
    [sourcePage, sourceTotalPages, sources],
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-foreground">Reporting</h2>
          <p className="text-sm text-muted-foreground">
            Finalisasi laporan dari hasil scraping, analisis AI, dan dokumentasi tautan.
          </p>
        </div>
      </div>
      <section className="space-y-4 border-y border-border py-5">
        <div>
          <p className="text-xs font-semibold text-muted-foreground">Context analisis</p>
          <p className="mt-1 text-sm">{context}</p>
        </div>
        {analysis ? (
          <div className="grid gap-4">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-semibold text-muted-foreground">Resume isu</p>
                <p className="mt-2 text-sm leading-6">{analysis.summary}</p>
              </CardContent>
            </Card>
            <InsightCarousel
              title="Analisis Posting, News, dan Komentar"
              metadata={{
                model: analysis.model,
                generatedAt: analysis.generatedAt,
              }}
              items={[
                {
                  type: "issue",
                  title: "Isu utama",
                  category: "Identifikasi Risiko & Kebocoran",
                  badgeText: "Critical Insight",
                  badgeTone: "critical",
                  content: analysis.issues || [],
                },
                {
                  type: "finding",
                  title: "Temuan lapangan",
                  category: "Persepsi Publik & Fakta Data",
                  badgeText: "Key Finding",
                  badgeTone: "warning",
                  content: analysis.findings || [],
                },
                {
                  type: "recommendation",
                  title: "Rekomendasi",
                  category: "Langkah Aksi & Mitigasi",
                  badgeText: "Strategic Action",
                  badgeTone: "info",
                  content: analysis.recommendations || [],
                },
              ]}
            />
            <div className="grid gap-4 lg:grid-cols-2">
              <AnalysisSection title="Cakupan sumber" items={analysis.sourceOverview} />
              <AnalysisSection
                title="Komentar kontroversial dengan like tertinggi"
                items={analysis.controversialCommentInsights}
              />
            </div>
          </div>
        ) : null}
        {intelligenceAnalysis ? (
          <div className="grid gap-4">
            <Card>
              <CardContent className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-muted-foreground">
                    Laporan eksekutif untuk pimpinan
                  </p>
                  <Badge variant="info">Confidence: {intelligenceAnalysis.confidence}</Badge>
                </div>
                <p className="text-sm leading-6">{intelligenceAnalysis.executiveSummary}</p>
                <p className="text-sm leading-6">
                  <span className="font-semibold">Situasi:</span>{" "}
                  {intelligenceAnalysis.situationOverview}
                </p>
                <p className="text-sm leading-6">
                  <span className="font-semibold">Dampak:</span>{" "}
                  {intelligenceAnalysis.impactAssessment}
                </p>
                <p className="text-sm leading-6">
                  <span className="font-semibold">Outlook:</span> {intelligenceAnalysis.outlook}
                </p>
                <p className="text-sm leading-6">
                  <span className="font-semibold">Penilaian ancaman:</span>{" "}
                  {intelligenceAnalysis.threatAssessment}
                </p>
              </CardContent>
            </Card>
            <InsightCarousel
              title="Key Judgments dan Early Warning"
              metadata={{
                model: intelligenceAnalysis.model,
                generatedAt: intelligenceAnalysis.generatedAt,
              }}
              items={[
                {
                  type: "finding",
                  title: "Key judgments",
                  category: "Produk Intelijen",
                  badgeText: "Judgment",
                  badgeTone: "critical",
                  content: intelligenceAnalysis.keyJudgments,
                },
                {
                  type: "issue",
                  title: "Aktor dan narasi",
                  category: "Pemetaan Narasi",
                  badgeText: "Narrative",
                  badgeTone: "warning",
                  content: intelligenceAnalysis.actorsAndNarratives,
                },
                {
                  type: "recommendation",
                  title: "Rekomendasi",
                  category: "Tindak Lanjut",
                  badgeText: "Action",
                  badgeTone: "info",
                  content: intelligenceAnalysis.recommendations,
                },
              ]}
            />
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {platforms.map((platform) => (
            <Badge key={platform} variant="info" className="capitalize">
              {platform}
            </Badge>
          ))}
          <Badge variant="outline">{sources.length} tautan posting</Badge>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-bold">Sumber posting per platform</h3>
        </div>
        {sources.length > 0 ? (
          <div className="space-y-3">
            <div className="divide-y divide-border rounded-md border border-border">
              {pagedSources.map((source) => (
                <div key={source.url} className="space-y-3 p-3 text-xs">
                  <div className="grid gap-2 md:grid-cols-[120px_1fr_auto] md:items-center">
                    <div>
                      <p className="font-semibold capitalize">{source.platform}</p>
                      <p className="text-muted-foreground">
                        {source.author ? `@${source.author.replace(/^@/, "")}` : source.query}
                      </p>
                    </div>
                    <p className="line-clamp-2 text-muted-foreground">
                      {source.caption ?? source.url}
                    </p>
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-primary"
                    >
                      Buka sumber
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                  {source.topComments.length > 0 ? (
                    <details className="rounded-md border border-border bg-muted/20">
                      <summary className="cursor-pointer px-3 py-2 font-semibold">
                        Lihat komentar teratas ({source.topComments.length})
                      </summary>
                      <div className="divide-y divide-border border-t border-border">
                        {source.topComments.map((comment, index) => (
                          <div key={`${comment.author}-${index}`} className="p-3">
                            <div className="flex justify-between gap-3">
                              <span className="font-semibold">
                                @{comment.author.replace(/^@/, "")}
                              </span>
                              <span className="tabular-nums text-muted-foreground">
                                {comment.likes} like
                              </span>
                            </div>
                            <p className="mt-1 leading-5 text-muted-foreground">{comment.text}</p>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}
                </div>
              ))}
            </div>
            <Pagination
              page={Math.min(sourcePage, sourceTotalPages)}
              totalPages={sourceTotalPages}
              label="Sumber posting"
              onPageChange={setSourcePage}
            />
          </div>
        ) : (
          <p className="rounded-md border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
            Tautan posting tidak tersedia pada payload engine yang selesai.
          </p>
        )}
      </section>

      <div className="rounded-lg">
        <ReportCreateForm
          investigations={investigations}
          isSubmitting={isSubmitting}
          onCancel={onBack}
          onSubmit={(values) => onSubmit(values, sources)}
          defaultInvestigationId={defaultInvestigationId}
          defaultTitle={defaultTitle}
          defaultSummary={defaultSummary}
          title="Simpan Laporan"
          submitLabel="Simpan Laporan"
        />
      </div>
    </div>
  );
}

function AnalysisSection({ title, items }: { title: string; items: string[] }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs font-semibold text-muted-foreground">{title}</p>
        {items.length > 0 ? (
          <ul className="mt-2 space-y-1.5 text-sm leading-5">
            {items.slice(0, 5).map((item) => (
              <li key={item}>- {item}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">Tidak ada data.</p>
        )}
      </CardContent>
    </Card>
  );
}
