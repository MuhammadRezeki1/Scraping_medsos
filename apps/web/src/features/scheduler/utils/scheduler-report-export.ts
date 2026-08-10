import {
  buildExecutiveWhatsAppBrief,
  type ExecutiveBriefInput,
} from "../../report/utils/executive-brief";
import { saveExecutiveReportPdf } from "../../report/utils/report-pdf";
import type { SchedulerDailyReport } from "../types/scheduler.types";

export function saveSchedulerExecutivePdf(report: SchedulerDailyReport): void {
  saveExecutiveReportPdf({
    ...report,
    classification: "CONFIDENTIAL",
    proContra: report.proContra,
  });
}

export function buildSchedulerWhatsAppBrief(
  report: SchedulerDailyReport,
  input: { schedulerId: string; executionId: string; origin: string },
): string {
  const positiveCount = report.proContra.proCount;
  const negativeCount = report.proContra.kontraCount;
  const neutralCount = report.proContra.neutralCount;
  const commentCount = positiveCount + negativeCount + neutralCount;
  const newsCount = report.sources.filter((source) =>
    source.platform.toLocaleLowerCase("id-ID").includes("news"),
  ).length;

  const brief: ExecutiveBriefInput = {
    title: report.title,
    context: report.context,
    generatedAt: report.updatedAt,
    executiveSummary: report.executiveSummary,
    situationOverview: report.situationOverview,
    impactAssessment: report.impactAssessment,
    outlook: report.outlook,
    keyJudgments: report.keyJudgments,
    threatAssessment: report.threatAssessment,
    priorityActions: report.priorityActions,
    confidence: report.confidence,
    sourceCount: report.sources.length,
    newsCount,
    commentCount,
    positiveCount,
    negativeCount,
    neutralCount,
    sentiment: report.sentiment,
    topics: report.issues,
    reportUrl: `${input.origin}/schedulers/${encodeURIComponent(
      input.schedulerId,
    )}/analysis?execution=${encodeURIComponent(input.executionId)}`,
  };

  return buildExecutiveWhatsAppBrief(brief);
}
