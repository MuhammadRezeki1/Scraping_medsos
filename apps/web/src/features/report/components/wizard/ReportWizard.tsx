"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { ScrapingStep } from "./steps/ScrapingStep";
import { AIAnalystStep } from "./steps/AIAnalystStep";
import { ReportingStep } from "./steps/ReportingStep";
import { ResultStep } from "./steps/ResultStep";
import type {
  CommentEnrichmentResult,
  ReportAiAnalysis,
  ReportIntelligenceAnalysis,
  ScrapingPlatform,
  ScrapingJobReference,
  StartScrapingInput,
  StartScrapingResult,
} from "../../types/report.types";
import type { ReportFormValues } from "../../schemas/report.schema";
import type { ReportSourceLink } from "../../utils/report-sources";
import { AlertDialog } from "../../../../components/ui/alert-dialog";
import type { InvestigationItem } from "../../../investigation/types/investigation.types";

interface ReportWizardProps {
  onCancel: () => void;
  currentStep: number;
  onStepChange: (step: number) => void;
  investigations: InvestigationItem[];
  canExecuteScraping: boolean;
  canEnrichComments: boolean;
  onScrapingSubmit: (input: StartScrapingInput) => void;
  isScrapingSubmitting: boolean;
  scrapingResult?: StartScrapingResult;
  onAiSubmit: (input: {
    context: string;
    jobs: ScrapingJobReference[];
  }) => void;
  isAiSubmitting: boolean;
  aiAnalysis?: ReportAiAnalysis;
  aiError: string | null;
  onCommentsSubmit: (input: {
    investigationId: string;
    commentLimits: Partial<Record<ScrapingPlatform, number>>;
    jobs: ScrapingJobReference[];
  }) => void;
  isCommentsSubmitting: boolean;
  commentResult?: CommentEnrichmentResult;
  commentsError: string | null;
  canGenerateIntelligence: boolean;
  onIntelligenceSubmit: (input: {
    context: string;
    jobs: ScrapingJobReference[];
  }) => void;
  isIntelligenceSubmitting: boolean;
  intelligenceAnalysis?: ReportIntelligenceAnalysis;
  intelligenceError: string | null;
  onReportSubmit: (
    values: ReportFormValues,
    sources: ReportSourceLink[],
    cb: () => void,
  ) => void;
  isReportSubmitting: boolean;
  generatedReportId: string | null;
}

const STEPS = [
  { id: 1, title: "Scraping data" },
  { id: 2, title: "AI extraction and GraphRAG" },
  { id: 3, title: "Reporting" },
  { id: 4, title: "Result" },
];

export function ReportWizard({
  onCancel,
  currentStep,
  onStepChange,
  investigations,
  canExecuteScraping,
  canEnrichComments,
  onScrapingSubmit,
  isScrapingSubmitting,
  scrapingResult,
  onAiSubmit,
  isAiSubmitting,
  aiAnalysis,
  aiError,
  onCommentsSubmit,
  isCommentsSubmitting,
  commentResult,
  commentsError,
  canGenerateIntelligence,
  onIntelligenceSubmit,
  isIntelligenceSubmitting,
  intelligenceAnalysis,
  intelligenceError,
  onReportSubmit,
  isReportSubmitting,
  generatedReportId,
}: ReportWizardProps) {
  const [reportTitle, setReportTitle] = useState("");
  const [alertState, setAlertState] = useState<{ open: boolean; title: string; desc: string; tone: "default" | "success" | "destructive" }>({ open: false, title: "", desc: "", tone: "default" });

  const handleNext = () => {
    if (currentStep < 4) onStepChange(currentStep + 1);
  };

  const handleBack = () => {
    if (currentStep > 1) onStepChange(currentStep - 1);
  };

  const renderStep = () => {
    switch (currentStep) {
      case 1:
        return (
          <ScrapingStep
            investigations={investigations}
            canExecute={canExecuteScraping}
            canEnrichComments={canEnrichComments}
            isSubmitting={isScrapingSubmitting}
            {...(scrapingResult ? { result: scrapingResult } : {})}
            onSubmit={(input) => {
              onScrapingSubmit(input);
            }}
            onNext={handleNext}
          />
        );
      case 2:
        return (
          <AIAnalystStep 
            onNext={handleNext}
            onBack={handleBack}
            context={scrapingResult?.context ?? ""}
            jobs={(scrapingResult?.jobs ?? []).map(
              ({ platform, registryJobId, query }) => ({
                platform,
                registryJobId,
                query,
              }),
            )}
            investigationId={scrapingResult?.investigationId ?? ""}
            includeTopComments={
              canEnrichComments && scrapingResult?.includeTopComments === true
            }
            commentLimits={scrapingResult?.commentLimits ?? {}}
            onEnrichComments={onCommentsSubmit}
            isCommentsSubmitting={isCommentsSubmitting}
            {...(commentResult ? { commentResult } : {})}
            commentsError={commentsError}
            onAnalyze={onAiSubmit}
            isSubmitting={isAiSubmitting}
            {...(aiAnalysis ? { analysis: aiAnalysis } : {})}
            error={aiError}
            canGenerateIntelligence={canGenerateIntelligence}
            onGenerateIntelligence={onIntelligenceSubmit}
            isIntelligenceSubmitting={isIntelligenceSubmitting}
            {...(intelligenceAnalysis ? { intelligenceAnalysis } : {})}
            intelligenceError={intelligenceError}
          />
        );
      case 3:
        return (
          <ReportingStep
            investigations={investigations}
            isSubmitting={isReportSubmitting}
            onBack={handleBack}
            defaultInvestigationId={scrapingResult?.investigationId ?? ""}
            defaultTitle={
              scrapingResult
                ? `Analisis ${
                    scrapingResult.mode === "hashtag" ? "Hashtag" : "Keyword"
                  }: ${scrapingResult.queries.join(", ")}`.slice(0, 180)
                : "Analisis Media Sosial"
            }
            defaultSummary={aiAnalysis?.summary ?? ""}
            context={scrapingResult?.context ?? ""}
            jobs={[
              ...(scrapingResult?.jobs ?? []).map(
                ({ platform, registryJobId, query }) => ({
                  platform,
                  registryJobId,
                  query,
                  kind: "search" as const,
                }),
              ),
              ...(commentResult?.jobs ?? []).map(
                ({ platform, registryJobId, query, parentPostUrl }) => ({
                  platform,
                  registryJobId,
                  query,
                  kind: "comments" as const,
                  parentPostUrl,
                }),
              ),
            ]}
            {...(aiAnalysis ? { analysis: aiAnalysis } : {})}
            {...(intelligenceAnalysis ? { intelligenceAnalysis } : {})}
            onSubmit={(values, sources) => {
              onReportSubmit(values, sources, () => {
                setReportTitle(values.title);
                setAlertState({
                  open: true,
                  title: "Laporan tersimpan",
                  desc: "Laporan analisis sudah disimpan dan siap dibuka dari daftar laporan.",
                  tone: "success",
                });
              });
            }}
          />
        );
      case 4:
        return (
          <ResultStep
            reportTitle={reportTitle}
            reportId={generatedReportId}
            onComplete={onCancel}
          />
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex flex-col rounded-xl bg-card text-card-foreground min-h-[70vh] shadow-lg overflow-hidden border border-border">
      {/* Wizard Header */}
      <div className="flex items-center justify-between p-4 border-b border-border bg-card">
        <div className="flex items-center gap-4">
          <button
            onClick={onCancel}
            className="text-muted-foreground hover:text-foreground transition-colors font-medium text-sm"
          >
            &larr; Batal & Kembali
          </button>
          <div className="text-xs text-muted-foreground hidden sm:block">
            Context: Pembuatan laporan analisis data otomatis
          </div>
        </div>
      </div>

      {/* Stepper */}
      <div className="flex bg-muted/30 border-b border-border p-4 gap-2 overflow-x-auto">
        {STEPS.map((step) => {
          const isActive = currentStep === step.id;
          const isCompleted = currentStep > step.id;
          return (
            <div
              key={step.id}
              className={`flex min-w-[150px] flex-1 flex-col p-3 rounded-md border ${
                isActive
                  ? "border-primary bg-primary/5"
                  : isCompleted
                  ? "border-border bg-muted/50"
                  : "border-border bg-transparent"
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span
                  className={`text-xs font-mono px-1.5 py-0.5 rounded ${
                    isActive || isCompleted
                      ? "bg-primary/10 text-primary"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  0{step.id}
                </span>
                {isCompleted && <Check className="w-4 h-4 text-primary" />}
              </div>
              <span
                className={`text-sm font-semibold ${
                  isActive || isCompleted ? "text-foreground" : "text-muted-foreground"
                }`}
              >
                {step.title}
              </span>
              <span
                className={`text-[10px] uppercase font-bold mt-1 tracking-wider ${
                  isActive
                    ? "text-primary"
                    : isCompleted
                    ? "text-muted-foreground"
                    : "text-muted-foreground/50"
                }`}
              >
                {isActive ? "ACTIVE" : isCompleted ? "COMPLETED" : "PENDING"}
              </span>
            </div>
          );
        })}
      </div>

      {/* Wizard Content */}
      <div className="flex-1 p-6 bg-card overflow-y-auto">
        {renderStep()}
      </div>

      <AlertDialog
        open={alertState.open}
        onOpenChange={(open) => setAlertState(prev => ({ ...prev, open }))}
        title={alertState.title}
        description={alertState.desc}
        tone={alertState.tone}
        confirmLabel="Lanjut"
        hideCancel
        onConfirm={() => {
          setAlertState(prev => ({ ...prev, open: false }));
          handleNext();
        }}
      />
    </div>
  );
}
