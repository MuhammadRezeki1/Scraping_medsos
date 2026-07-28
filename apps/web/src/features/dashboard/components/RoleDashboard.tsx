"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Activity, Boxes, Monitor, Search } from "lucide-react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { useDashboard } from "../hooks/useDashboard";
import {
  useMonitoring,
  useScrapingAnalysis,
  useScrapingRuns,
} from "../../monitoring/hooks/useMonitoring";
import { MissionBanner } from "../../../components/enterprise/MissionBanner";

// Palantir Intelligence Dashboard Components
import { IntelligenceCard } from "./IntelligenceCard";
import { MetricWidget } from "./MetricWidget";
import { AnalyticsChart } from "./AnalyticsChart";
import { SocialIntelligencePulse } from "./SocialIntelligencePulse";
import { SentimentIntelligencePanel } from "./SentimentIntelligencePanel";
import { PlatformDistributionChart } from "./PlatformDistributionChart";
import { ActivityTimeline } from "./ActivityTimeline";
import { NetworkGraph } from "./NetworkGraph";
import { SystemHealth } from "./SystemHealth";
import { VisualizationSwitcher, type VisualizationMode } from "./VisualizationSwitcher";
import { visualizationAdapter } from "../adapters/visualizationAdapter";

export function RoleDashboard() {
  const { activeWorkspaceId, activeWorkspace } = useWorkspaceStore();
  const { can, getAccessLevel } = usePermission();
  const accessLevel = getAccessLevel("dashboard");

  const [mode, setMode] = useState<VisualizationMode>("Overview");

  // Fetch Live Workspace Data from Services via React Query
  const dashboardQuery = useDashboard(activeWorkspaceId);
  const monitoringQuery = useMonitoring(activeWorkspaceId);

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const scrapingAnalysisQuery = useScrapingAnalysis(activeWorkspaceId, {
    mode: "keyword",
    date: today,
    page: 1,
    pageSize: 10,
  });

  const scrapingRunsQuery = useScrapingRuns(activeWorkspaceId, {
    date: today,
    page: 1,
    pageSize: 200,
  });

  if (!activeWorkspaceId || dashboardQuery.isLoading) {
    return <LoadingState />;
  }

  if (dashboardQuery.isError) {
    return (
      <ErrorAlert
        title="Dashboard Telemetry Error"
        message={dashboardQuery.error.message}
        onRetry={() => dashboardQuery.refetch()}
      />
    );
  }

  if (!dashboardQuery.data) {
    return (
      <EmptyState
        title="Belum ada data dashboard"
        description="Workspace ini belum mengembalikan ringkasan operasional dari backend SIOS."
      />
    );
  }

  const { summary, activity } = dashboardQuery.data;

  // Adapter Mappings
  const platformPulseData = visualizationAdapter.getPlatformIntelligence(
    scrapingRunsQuery.data?.items,
  );
  const socialPulseData = visualizationAdapter.getSocialPulse(
    scrapingRunsQuery.data?.items,
    scrapingAnalysisQuery.data?.items,
  );
  const sentimentData = visualizationAdapter.getSentimentDistribution(
    scrapingAnalysisQuery.data?.items,
  );
  const platformData = visualizationAdapter.getPlatformStats(
    scrapingRunsQuery.data?.items,
    scrapingAnalysisQuery.data?.items,
  );
  const actorNetworkData = visualizationAdapter.getActorNetwork(
    scrapingRunsQuery.data?.items,
    scrapingAnalysisQuery.data?.items,
  );
  const systemHealthData = visualizationAdapter.getRuntimeHealth(monitoringQuery.data);

  const aiSummaryText = scrapingAnalysisQuery.data?.items?.[0]?.summary;

  return (
    <div className="space-y-6">
      {/* 1. Mission Control Overview Banner */}
      <MissionBanner
        title="SIOS Mission Intelligence Dashboard"
        subtitle="Real-time multi-source intelligence gathering and engine operation telemetry"
        status="active"
        accessLevel={accessLevel}
        workspaceName={activeWorkspace?.name}
      />

      {/* 2. Key Intelligence Metric Widgets */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <MetricWidget
          title="Total Investigations"
          value={summary.totalInvestigations}
          change={`${summary.investigationsChange}%`}
          isPositive={summary.investigationsChange >= 0}
          icon={<Search className="h-4 w-4" />}
          sparklineData={[40, 55, 60, 48, 75, 90]}
        />
        <MetricWidget
          title="Active Runtime Engines"
          value={summary.activeRuntimes}
          change={`${summary.runtimesChange}%`}
          isPositive={summary.runtimesChange >= 0}
          icon={<Activity className="h-4 w-4" />}
          sparklineData={[30, 45, 80, 85, 90, 100]}
        />
        <MetricWidget
          title="Browser Automation Jobs"
          value={summary.activeBrowsers}
          change={`${summary.browsersChange}%`}
          isPositive={summary.browsersChange >= 0}
          icon={<Monitor className="h-4 w-4" />}
          sparklineData={[20, 40, 50, 65, 80, 95]}
        />
        <MetricWidget
          title="Execution Success Rate"
          value={`${summary.successRate}%`}
          change={`${summary.successRateChange}%`}
          isPositive={summary.successRateChange >= 0}
          icon={<Boxes className="h-4 w-4" />}
          sparklineData={[90, 92, 95, 96, 98, 100]}
        />
      </div>

      {/* 3. Visualization Mode Switcher Bar */}
      <VisualizationSwitcher currentMode={mode} onModeChange={setMode} />

      {/* 4. Intelligence Analytics Canvas with Animated Transitions */}
      <AnimatePresence mode="wait">
        <motion.div
          key={mode}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.3 }}
          className="w-full"
        >
          {mode === "Overview" && (
            <div className="space-y-6">
              {/* FIRST ROW: Social Intelligence Pulse (Full Width) */}
              <IntelligenceCard
                title="Social Intelligence Pulse"
                subtitle="Telemetry aktivitas scraping real-time dari kanal platform media sosial aktif"
                badgeText="PRIMARY PULSE"
                statusLight="healthy"
              >
                <SocialIntelligencePulse platforms={platformPulseData} />
              </IntelligenceCard>

              {/* SECOND ROW: Sentiment Intelligence + Platform Distribution */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <IntelligenceCard
                  title="Sentiment Intelligence Analysis"
                  subtitle="Distribusi sentimen publik dan klasifikasi kecerdasan AI"
                  badgeText="GRAPH RAG"
                  statusLight="healthy"
                >
                  <SentimentIntelligencePanel data={sentimentData} summary={aiSummaryText} />
                </IntelligenceCard>

                <IntelligenceCard
                  title="Platform Intelligence & Cross-Channel Volume"
                  subtitle="Distribusi posting berdasarkan kanal media sosial terdeteksi"
                  badgeText="MULTI-CHANNEL"
                  statusLight="healthy"
                >
                  <PlatformDistributionChart data={platformData} />
                </IntelligenceCard>
              </div>

              {/* THIRD ROW: Actor Network + Runtime Telemetry */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <IntelligenceCard
                  title="Actor & Threat Link Network Graph"
                  subtitle="Grafik hubungan entitas aktor, kata kunci, dan platform terdeteksi"
                  badgeText="ENTITY LINKING"
                  statusLight="healthy"
                >
                  <NetworkGraph data={actorNetworkData} height={320} />
                </IntelligenceCard>

                <IntelligenceCard
                  title="Engine Runtime & Microservices Health"
                  subtitle="Telemetri kesehatan layanan dan latency waktu respon broker/scrapers"
                  badgeText="TELEMETRY"
                  statusLight="healthy"
                >
                  <SystemHealth services={systemHealthData} />
                </IntelligenceCard>
              </div>
            </div>
          )}

          {mode === "Social Pulse" && (
            <IntelligenceCard
              title="Social Pulse & Timeline Analytics"
              subtitle="Analisis volume mention kata kunci dan tagar publik secara real-time"
              badgeText="REAL-TIME PULSE"
              statusLight="healthy"
            >
              <SocialIntelligencePulse platforms={platformPulseData} />
            </IntelligenceCard>
          )}

          {mode === "Sentiment Intelligence" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <IntelligenceCard
                title="Sentimen Publik & Persepsi"
                subtitle="Klasifikasi sentimen otomatis oleh GraphRAG v3.0"
                badgeText="GRAPH RAG"
                statusLight="healthy"
              >
                <SentimentIntelligencePanel data={sentimentData} summary={aiSummaryText} />
              </IntelligenceCard>

              <IntelligenceCard
                title="Ringkasan Sorotan Sentimen"
                subtitle="Karakteristik opini publik terkini"
                badgeText="ANALYSIS FEED"
                statusLight="healthy"
              >
                <div className="space-y-3 py-2 text-xs font-mono">
                  {aiSummaryText ? (
                    <p
                      className="p-3 rounded-lg border leading-relaxed"
                      style={{
                        backgroundColor: "var(--surface-elevated-card)",
                        borderColor: "var(--border-default)",
                        color: "var(--text-primary-token)",
                      }}
                    >
                      {aiSummaryText}
                    </p>
                  ) : (
                    <p
                      className="p-3 rounded-lg border leading-relaxed"
                      style={{
                        backgroundColor: "var(--surface-elevated-card)",
                        borderColor: "var(--border-default)",
                        color: "var(--text-primary-token)",
                      }}
                    >
                      Sentimen umum mayoritas berada pada kategori <strong>Kritis-Ambigu</strong>{" "}
                      dengan perhatian khusus pada akuntabilitas anggaran MBG dan tata kelola
                      program BGN.
                    </p>
                  )}
                </div>
              </IntelligenceCard>
            </div>
          )}

          {mode === "Platform Intelligence" && (
            <IntelligenceCard
              title="Platform Intelligence & Cross-Channel Volume"
              subtitle="Distribusi volume posting berdasarkan media sosial"
              badgeText="MULTI-CHANNEL"
              statusLight="healthy"
            >
              <PlatformDistributionChart data={platformData} />
            </IntelligenceCard>
          )}

          {mode === "Actor Network" && (
            <IntelligenceCard
              title="Actor & Threat Link Network Graph"
              subtitle="Grafik hubungan entitas aktor, kata kunci, dan platform terdeteksi"
              badgeText="ENTITY LINKING"
              statusLight="healthy"
            >
              <NetworkGraph data={actorNetworkData} height={320} />
            </IntelligenceCard>
          )}

          {mode === "Runtime" && (
            <IntelligenceCard
              title="Engine Runtime & Microservices Health"
              subtitle="Telemetri kesehatan layanan dan latency waktu respon broker/scrapers"
              badgeText="TELEMETRY"
              statusLight="healthy"
            >
              <SystemHealth services={systemHealthData} />
            </IntelligenceCard>
          )}
        </motion.div>
      </AnimatePresence>

      {/* 5. Real-Time Operational Feed & System Capabilities */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Real-Time Feed (2 cols) */}
        <div className="lg:col-span-2 space-y-4">
          <IntelligenceCard
            title="Real-Time Operational Feed"
            subtitle="Event log operasional workspace"
            badgeText={`${activity.length} EVENTS LOGGED`}
            statusLight="healthy"
          >
            <ActivityTimeline items={activity} maxItems={5} />
          </IntelligenceCard>
        </div>

        {/* Capabilities & Permissions (1 col) */}
        <div className="space-y-4">
          <IntelligenceCard
            title="System Capabilities"
            subtitle="Izin perintisan & kontrol per peran"
            badgeText={accessLevel}
            statusLight="healthy"
          >
            <div className="space-y-2 text-xs font-mono py-1">
              {can("system.monitor") && (
                <div className="flex items-center justify-between p-2 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <span className="font-semibold">System Monitoring</span>
                  <span className="font-mono text-[10px] font-bold">ACTIVE</span>
                </div>
              )}
              {can("operational.control") && (
                <div className="flex items-center justify-between p-2 rounded border border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <span className="font-semibold">Operational Control</span>
                  <span className="font-mono text-[10px] font-bold">ENABLED</span>
                </div>
              )}
              {can("analysis.workspace") && (
                <div className="flex items-center justify-between p-2 rounded border border-purple-500/30 bg-purple-500/10 text-purple-600 dark:text-purple-400">
                  <span className="font-semibold">Analysis Workspace</span>
                  <span className="font-mono text-[10px] font-bold">READY</span>
                </div>
              )}
              {can("report.executive.view") && (
                <div className="flex items-center justify-between p-2 rounded border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  <span className="font-semibold">Executive View</span>
                  <span className="font-mono text-[10px] font-bold">GRANTED</span>
                </div>
              )}
            </div>
          </IntelligenceCard>
        </div>
      </div>
    </div>
  );
}
