"use client";

import React, { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Download } from "lucide-react";
import { AlertDialog } from "../../../../components/ui/alert-dialog";
import { Button } from "../../../../components/ui/button";
import { saveExecutiveReportPdf } from "../../../report/utils/report-pdf";
import { WorkspaceTabs, SecondaryWorkspaceTabId } from "./WorkspaceTabs";
import { ExecutiveSummaryTab } from "./ExecutiveSummaryTab";
import { AIAnalysisTab } from "./AIAnalysisTab";
import { SourceIntelligenceTab } from "./SourceIntelligenceTab";
import { TopCommentsTab } from "./TopCommentsTab";
import { ExecutiveReportTab } from "./ExecutiveReportTab";
import type { ScrapingAnalysisItem } from "../../types/monitoring.types";
import type { PostItemData } from "../intelligence/PostCard";

interface MonitoringWorkspaceProps {
  item: ScrapingAnalysisItem;
  onCopyWA?: () => void;
}

export function MonitoringWorkspace({ item, onCopyWA }: MonitoringWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<SecondaryWorkspaceTabId>("executive-summary");
  const [pdfAlertOpen, setPdfAlertOpen] = useState(false);

  const allPosts = useMemo(() => {
    const postsList: PostItemData[] = [];
    if (!item.topCommentsByPlatform) return postsList;

    for (const group of item.topCommentsByPlatform) {
      const postsInGroup = commentPosts(group);
      for (const p of postsInGroup) {
        postsList.push({
          platform: group.platform,
          postUrl: p.postUrl,
          postAuthor: p.postAuthor,
          postCaption: p.postCaption,
          ...(p.postImageUrl ? { postImageUrl: p.postImageUrl } : {}),
          comments: p.comments || [],
        });
      }
    }
    return postsList;
  }, [item.topCommentsByPlatform]);

  const totalCommentsCount = useMemo(() => {
    return allPosts.reduce((sum, p) => sum + (p.comments?.length || 0), 0);
  }, [allPosts]);

  return (
    <div className="space-y-5 rounded-2xl border border-border bg-card/60 p-4 sm:p-6 shadow-xs transition-colors duration-200">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-xs font-bold uppercase text-foreground">{item.title}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Analisis AI dan laporan eksekutif tersimpan
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="gap-2"
          onClick={() => {
            saveExecutiveReportPdf({
              id: item.id,
              title: item.title,
              status: item.source,
              updatedAt: item.generatedAt || item.createdAt,
              context: item.context,
              queries: item.queries,
              summary: item.summary,
              sourceOverview: item.sourceOverview,
              controversialCommentInsights: item.controversialCommentInsights,
              issues: item.issues,
              findings: item.findings,
              recommendations: item.recommendations,
              sentiment: item.sentiment,
              sourceCount: item.sourceCount,
              executiveSummary: item.executiveSummary,
              situationOverview: item.situationOverview,
              impactAssessment: item.impactAssessment,
              outlook: item.outlook,
              keyJudgments: item.keyJudgments,
              threatAssessment: item.threatAssessment,
              indicators: item.indicators,
              priorityActions: item.priorityActions,
              confidence: item.confidence,
              sources: allPosts.map((post) => ({
                platform: post.platform ?? "unknown",
                author: post.postAuthor,
                caption: post.postCaption,
                url: post.postUrl,
                topComments: post.comments,
              })),
            });
            setPdfAlertOpen(true);
          }}
        >
          <Download className="h-4 w-4" />
          Simpan PDF
        </Button>
      </div>
      {/* ── Secondary Workspace Tabs Navigation Header ──────────────────── */}
      <WorkspaceTabs
        activeTab={activeTab}
        onTabChange={setActiveTab}
        counts={{
          comments: totalCommentsCount,
          sources: allPosts.length,
          issues: item.issues?.length || 0,
        }}
      />

      {/* ── Tab Content Switching with Framer Motion ─────────────────────── */}
      <div className="relative min-h-[400px]">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
          >
            {activeTab === "executive-summary" && (
              <ExecutiveSummaryTab
                item={item}
                totalCommentsCount={totalCommentsCount}
                onCopySuccess={onCopyWA}
              />
            )}

            {activeTab === "ai-analysis" && (
              <AIAnalysisTab
                issues={item.issues || []}
                findings={item.findings || []}
                recommendations={item.recommendations || []}
              />
            )}

            {activeTab === "source-intelligence" && (
              <SourceIntelligenceTab item={item} allPosts={allPosts} />
            )}

            {activeTab === "top-comments" && <TopCommentsTab allPosts={allPosts} />}

            {activeTab === "executive-report" && <ExecutiveReportTab item={item} />}
          </motion.div>
        </AnimatePresence>
      </div>
      <AlertDialog
        open={pdfAlertOpen}
        title="PDF analisis disimpan"
        description="Ringkasan AI, laporan eksekutif, sumber, dan komentar tersimpan dalam satu PDF."
        confirmLabel="Tutup"
        hideCancel
        tone="success"
        onConfirm={() => setPdfAlertOpen(false)}
        onOpenChange={setPdfAlertOpen}
      />
    </div>
  );
}

function commentPosts(
  group: ScrapingAnalysisItem["topCommentsByPlatform"][number],
): NonNullable<ScrapingAnalysisItem["topCommentsByPlatform"][number]["posts"]> {
  if (Array.isArray(group.posts)) return group.posts;
  if (!Array.isArray(group.comments)) return [];

  const posts = new Map<
    string,
    NonNullable<ScrapingAnalysisItem["topCommentsByPlatform"][number]["posts"]>[number]
  >();
  for (const comment of group.comments) {
    const key = comment.postUrl || `unknown-${comment.postAuthor}`;
    const post = posts.get(key) ?? {
      postUrl: comment.postUrl,
      postAuthor: comment.postAuthor,
      postCaption: "",
      postImageUrl: "",
      comments: [],
    };
    post.comments.push({
      author: comment.author,
      text: comment.text,
      likes: comment.likes,
    });
    posts.set(key, post);
  }
  return [...posts.values()];
}
