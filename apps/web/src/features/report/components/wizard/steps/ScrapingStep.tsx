"use client";

import { ScrapingReportForm } from "../../ScrapingReportForm";
import type { StartScrapingInput, StartScrapingResult } from "../../../types/report.types";
import { useState } from "react";
import { ScrapingResultDialog } from "./ScrapingResultDialog";
import type { InvestigationItem } from "../../../../investigation/types/investigation.types";
import { useWorkspaceStore } from "../../../../../stores/workspace.store";
import { useScrapingBatchResults } from "../../../hooks/useReports";

interface ScrapingStepProps {
  investigations: InvestigationItem[];
  canExecute: boolean;
  canEnrichComments: boolean;
  isSubmitting: boolean;
  result?: StartScrapingResult;
  onSubmit: (input: StartScrapingInput) => void;
  onNext: () => void;
}

export function ScrapingStep({
  investigations,
  canExecute,
  canEnrichComments,
  isSubmitting,
  result,
  onSubmit,
  onNext,
}: ScrapingStepProps) {
  const { activeWorkspaceId } = useWorkspaceStore();
  const [dismissedResult, setDismissedResult] =
    useState<StartScrapingResult | null>(null);
  const showResult = Boolean(result && result !== dismissedResult);
  const references =
    result?.jobs.map(({ platform, registryJobId, query }) => ({
      platform,
      registryJobId,
      query,
    })) ?? [];
  const batchQuery = useScrapingBatchResults(activeWorkspaceId, references);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-foreground">Scraping Data</h2>
          <p className="text-sm text-muted-foreground">Pilih investigation dan atur parameter scraping untuk platform yang dituju.</p>
        </div>
      </div>

      <div className="rounded-lg">
        <ScrapingReportForm
          investigations={investigations}
          canExecute={canExecute}
          canEnrichComments={canEnrichComments}
          isSubmitting={isSubmitting}
          isBatchActive={Boolean(result && (!batchQuery.data || batchQuery.data.pending > 0))}
          {...(result ? { result } : {})}
          onSubmit={onSubmit}
        />
      </div>

      <ScrapingResultDialog 
        open={showResult}
        {...(result ? { result } : {})}
        {...(batchQuery.data ? { batch: batchQuery.data } : {})}
        isLoading={batchQuery.isFetching}
        error={batchQuery.error?.message ?? null}
        onRefresh={() => batchQuery.refetch()}
        onNext={onNext}
        onReset={() => setDismissedResult(result ?? null)}
      />
    </div>
  );
}
