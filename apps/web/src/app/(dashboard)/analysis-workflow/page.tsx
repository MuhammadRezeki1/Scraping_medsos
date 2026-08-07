"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BrainCircuit, ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "../../../components/common/PageHeader";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { PermissionGuard } from "../../../features/auth/components/PermissionGuard";
import { datasetService } from "../../../features/dataset/services/dataset.service";
import { useWorkspaceStore } from "../../../stores/workspace.store";

export default function AnalysisWorkflowPage() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [topicId, setTopicId] = useState("");
  const topics = useQuery({
    queryKey: ["dataset", workspaceId, "topics"],
    queryFn: datasetService.topics,
    enabled: Boolean(workspaceId),
  });
  const analyses = useQuery({
    queryKey: ["dataset", workspaceId, "analyses"],
    queryFn: datasetService.analyses,
    enabled: Boolean(workspaceId),
  });
  const create = useMutation({
    mutationFn: () =>
      datasetService.createAnalysis({
        title: title.trim(),
        ...(topicId ? { masterTopicId: topicId } : {}),
        filter: topicId ? { topicId } : {},
      }),
    onSuccess: () => {
      setTitle("");
      void queryClient.invalidateQueries({ queryKey: ["dataset", workspaceId, "analyses"] });
    },
  });
  return (
    <PermissionGuard module="analysis-workflow">
      <PageHeader
        title="Analysis Workflow"
        description="Dataset, AI Summary, Entity, Sentiment, Trend, Network, dan Final Report."
      />
      <div className="space-y-5">
        <section className="grid gap-3 rounded-md border border-border bg-card p-4 md:grid-cols-[1fr_260px_auto]">
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Judul analisis, misalnya Monitoring Tukin ASN"
          />
          <select
            value={topicId}
            onChange={(event) => setTopicId(event.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">Semua master topic</option>
            {(topics.data?.items ?? []).map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.category} / {topic.name} ({topic._count.posts})
              </option>
            ))}
          </select>
          <Button
            disabled={!title.trim() || create.isPending}
            onClick={() => create.mutate()}
          >
            <Plus className="mr-2 h-4 w-4" />
            Buat Analisis
          </Button>
        </section>

        <div className="overflow-hidden rounded-md border border-border">
          {(analyses.data?.items ?? []).map((analysis) => (
            <Link
              key={analysis.id}
              href={`/analysis-workflow/${analysis.id}`}
              className="flex items-center gap-4 border-b border-border bg-card px-4 py-4 transition-colors last:border-0 hover:bg-accent/40"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <BrainCircuit className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{analysis.title}</p>
                <p className="text-xs text-muted-foreground">
                  {analysis.masterTopic
                    ? `${analysis.masterTopic.category} / ${analysis.masterTopic.name}`
                    : "Lintas master topic"}{" "}
                  | {new Date(analysis.updatedAt).toLocaleString("id-ID")}
                </p>
              </div>
              <span className="rounded bg-muted px-2 py-1 font-mono text-[10px]">
                {analysis.status}
              </span>
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            </Link>
          ))}
          {!analyses.data?.items.length && (
            <div className="py-16 text-center text-sm text-muted-foreground">
              Belum ada workflow analisis.
            </div>
          )}
        </div>
      </div>
    </PermissionGuard>
  );
}
