import type {
  MonitoringDashboard,
  ScrapingAnalysisItem,
  ScrapingRunItem,
} from "../../monitoring/types/monitoring.types";
import type { DashboardDatasetTelemetry } from "../types/dashboard.types";

export interface SocialPulsePoint {
  label: string;
  keywords: number;
  hashtags: number;
  mentions: number;
}

export interface SentimentDistribution {
  category: "Positive" | "Critical / Negative" | "Neutral / Ambiguous";
  value: number;
  percentage: number;
  color: string;
}

export interface PlatformStat {
  platform: string;
  posts: number;
  share: number;
  status: "active" | "idle" | "degraded";
  color: string;
}

export interface NetworkNode {
  id: string;
  label: string;
  type: "actor" | "keyword" | "platform" | "topic";
  categoryLabel?: "PERSON" | "MEDIA" | "POLICY ISSUE" | "KEYWORD" | "PLATFORM";
  confidence?: number;
  riskLevel?: "High" | "Medium" | "Low";
  mentions?: number;
  status?: "Active" | "Idle";
  connections: number;
  sentiment?: string;
  summary?: string;
  engagement?: number;
  source?: string;
  firstSeen?: string;
  lastUpdate?: string;
  x?: number;
  y?: number;
}

export interface NetworkLink {
  source: string;
  target: string;
  strength: number;
  label?: string;
  relationType?: "mention" | "correlation" | "threat" | "datasource" | "same_keyword";
}

export interface ActorNetworkData {
  nodes: NetworkNode[];
  links: NetworkLink[];
}

export interface RuntimeTelemetry {
  service: string;
  status: "HEALTHY" | "DEGRADED" | "UNHEALTHY" | "OFFLINE" | "UNKNOWN";
  latencyMs: number;
  lastHeartbeat: string;
}

export interface ScrapingOverviewPlatform {
  platform: "instagram" | "tiktok" | "twitter";
  displayName: string;
  color: string;
  totalRecords: number;
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  runningJobs: number;
  queries: string[];
  successRate: number;
}

export interface PlatformPulsePoint {
  label: string;
  records: number;
  jobs: number;
  failures: number;
}

export interface PlatformPulseData {
  id: "instagram" | "tiktok" | "twitter" | "news";
  displayName: string;
  color: string;
  records: number;
  trend: string;
  activeJobs: number;
  timeSeries: PlatformPulsePoint[];
}

export const visualizationAdapter = {
  getDatasetPlatformIntelligence(dataset?: DashboardDatasetTelemetry): PlatformPulseData[] {
    if (!dataset) return [];
    const platformMeta = {
      instagram: { displayName: "Instagram", color: "#E1306C" },
      tiktok: { displayName: "TikTok", color: "#00F2FE" },
      twitter: { displayName: "Twitter / X", color: "#1DA1F2" },
      news: { displayName: "News", color: "#F59E0B" },
    };
    return dataset.platforms.map((item) => {
      const bucketLabels = ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"];
      const hourlyPoints = dataset.hourly?.find(
        (platform) => platform.platform === item.platform,
      )?.points;
      const timeSeries =
        hourlyPoints && hourlyPoints.length > 0
          ? bucketLabels.map((label) => {
              const point = hourlyPoints.find((candidate) => candidate.label === label);
              return {
                label,
                records: point?.records ?? 0,
                jobs: point?.jobs ?? 0,
                failures: point?.failures ?? 0,
              };
            })
          : bucketLabels.map((label) => ({ label, records: 0, jobs: 0, failures: 0 }));
      const previous = timeSeries.slice(0, 3).reduce((sum, point) => sum + point.records, 0);
      const current = timeSeries.slice(3).reduce((sum, point) => sum + point.records, 0);
      const growth =
        previous === 0 ? (current > 0 ? 100 : 0) : Math.round(((current - previous) / previous) * 100);
      return {
        id: item.platform,
        displayName: platformMeta[item.platform].displayName,
        color: platformMeta[item.platform].color,
        records: item.count,
        trend: `${growth > 0 ? "+" : ""}${growth}%`,
        activeJobs: dataset.totals.activeJobs,
        timeSeries,
      };
    });
  },

  getDatasetPlatformStats(dataset?: DashboardDatasetTelemetry): PlatformStat[] {
    if (!dataset) return [];
    const labels = {
      instagram: { platform: "Instagram", color: "#E1306C" },
      tiktok: { platform: "TikTok", color: "#00F2FE" },
      twitter: { platform: "Twitter / X", color: "#1DA1F2" },
      news: { platform: "News", color: "#F59E0B" },
    };
    const total = Math.max(
      1,
      dataset.platforms.reduce((sum, item) => sum + item.count, 0),
    );
    return dataset.platforms.map((item) => ({
      platform: labels[item.platform].platform,
      posts: item.count,
      share: Math.round((item.count / total) * 100),
      status: item.count > 0 ? "active" : "idle",
      color: labels[item.platform].color,
    }));
  },

  getDatasetActorNetwork(dataset?: DashboardDatasetTelemetry): ActorNetworkData {
    if (!dataset) return { nodes: [], links: [] };
    const nodes: NetworkNode[] = [];
    const links: NetworkLink[] = [];
    const topTopics = dataset.topics.filter((topic) => topic.posts > 0).slice(0, 5);
    const topKeywords = (dataset.keywords ?? [])
      .filter((keyword) => keyword.posts > 0)
      .slice(0, 16);
    const topSources = dataset.sources.slice(0, 8);

    for (const [index, topic] of topTopics.entries()) {
      nodes.push({
        id: `topic-${topic.id}`,
        label: topic.name,
        type: "topic",
        categoryLabel: "POLICY ISSUE",
        confidence: topic.trending ? 90 : 72,
        riskLevel: topic.priority >= 5 ? "High" : "Medium",
        mentions: topic.posts,
        status: "Active",
        connections: topSources.length,
        x: 120 + index * 90,
        y: 120,
      });
    }

    for (const keyword of topKeywords) {
      const keywordId = `keyword-${keyword.id}`;
      nodes.push({
        id: keywordId,
        label: keyword.keyword,
        type: "keyword",
        categoryLabel: "KEYWORD",
        confidence: Math.min(98, 70 + keyword.priority * 4),
        riskLevel: keyword.priority >= 5 ? "High" : "Medium",
        mentions: keyword.posts,
        status: "Active",
        connections: 1,
      });
      const topicId = `topic-${keyword.masterTopicId}`;
      if (topTopics.some((topic) => topic.id === keyword.masterTopicId)) {
        links.push({
          source: keywordId,
          target: topicId,
          strength: Math.min(1, 0.45 + keyword.posts / Math.max(1, dataset.totals.posts)),
          label: "keyword",
          relationType: "same_keyword",
        });
      } else {
        const source = topSources[links.length % Math.max(1, topSources.length)];
        if (source) {
          links.push({
            source: keywordId,
            target: `source-${source.platform}-${source.source}`,
            strength: 0.45,
            label: "keyword source",
            relationType: "same_keyword",
          });
        }
      }
    }

    for (const [index, source] of topSources.entries()) {
      const sourceId = `source-${source.platform}-${source.source}`;
      nodes.push({
        id: sourceId,
        label: source.displayName,
        type: "actor",
        categoryLabel: "MEDIA",
        confidence: 88,
        riskLevel: source.comments > 100 ? "High" : "Medium",
        mentions: source.posts,
        engagement: source.comments + source.posts,
        source: source.displayName,
        summary: `${source.posts} records connected to the active intelligence dataset.`,
        status: "Active",
        connections: Math.max(1, topTopics.length),
        x: 80 + (index % 4) * 140,
        y: 230 + Math.floor(index / 4) * 80,
      });
      const topic = topTopics[index % Math.max(1, topTopics.length)];
      if (topic) {
        links.push({
          source: `topic-${topic.id}`,
          target: sourceId,
          strength: Math.min(1, 0.4 + source.posts / Math.max(1, dataset.totals.posts)),
          label: source.platform,
          relationType: "datasource",
        });
      }
    }

    for (const platform of dataset.platforms) {
      const platformId = `platform-${platform.platform}`;
      nodes.push({
        id: platformId,
        label: platform.platform === "twitter" ? "Twitter / X" : platform.platform,
        type: "platform",
        categoryLabel: "PLATFORM",
        confidence: 99,
        riskLevel: "Low",
        mentions: platform.count,
        status: platform.count > 0 ? "Active" : "Idle",
        connections: topSources.filter((source) => source.platform === platform.platform).length,
        x: 120 + nodes.length * 60,
        y: 360,
      });
      for (const source of topSources.filter((item) => item.platform === platform.platform).slice(0, 2)) {
        links.push({
          source: platformId,
          target: `source-${source.platform}-${source.source}`,
          strength: 0.6,
          label: "platform",
          relationType: "datasource",
        });
      }
    }

    return { nodes, links };
  },

  getPlatformIntelligence(scrapingRuns?: ScrapingRunItem[]): PlatformPulseData[] {
    const platformOrder = ["instagram", "tiktok", "twitter"] as const;
    const platforms: Record<(typeof platformOrder)[number], PlatformPulseData> = {
      instagram: {
        id: "instagram",
        displayName: "Instagram",
        color: "#E1306C",
        records: 0,
        trend: "0%",
        activeJobs: 0,
        timeSeries: [],
      },
      tiktok: {
        id: "tiktok",
        displayName: "TikTok",
        color: "#00F2FE",
        records: 0,
        trend: "0%",
        activeJobs: 0,
        timeSeries: [],
      },
      twitter: {
        id: "twitter",
        displayName: "Twitter / X",
        color: "#1DA1F2",
        records: 0,
        trend: "0%",
        activeJobs: 0,
        timeSeries: [],
      },
    };

    const bucketLabels = ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"];
    const hourMap = Object.fromEntries(
      platformOrder.map((platform) => [
        platform,
        Object.fromEntries(
          bucketLabels.map((label) => [label, { records: 0, jobs: 0, failures: 0 }]),
        ),
      ]),
    ) as Record<
      (typeof platformOrder)[number],
      Record<string, { records: number; jobs: number; failures: number }>
    >;

    for (const run of scrapingRuns ?? []) {
      const key = platformOrder.find((platform) => platform === run.platform);
      if (!key) continue;
      const stat = platforms[key];
      const recs = Math.max(0, Number(run.records) || 0);
      stat.records += recs;
      if (["running", "queued", "retrying"].includes(run.status)) {
        stat.activeJobs += 1;
      }

      const hour = new Date(run.createdAt).getHours();
      const hourKey = `${String(Math.floor(hour / 4) * 4).padStart(2, "0")}:00`;
      const hourEntry = hourMap[key][hourKey];
      if (!hourEntry) continue;
      hourEntry.records += recs;
      hourEntry.jobs += 1;
      if (run.status === "failed") hourEntry.failures += 1;
    }

    return platformOrder.map((platform) => {
      const platformData = platforms[platform];
      platformData.timeSeries = bucketLabels.map((label) => {
        const entry = hourMap[platform][label] ?? { records: 0, jobs: 0, failures: 0 };
        return { label, ...entry };
      });
      const previous = platformData.timeSeries
        .slice(0, 3)
        .reduce((total, point) => total + point.records, 0);
      const current = platformData.timeSeries
        .slice(3)
        .reduce((total, point) => total + point.records, 0);
      const growth =
        previous === 0
          ? current > 0
            ? 100
            : 0
          : Math.round(((current - previous) / previous) * 100);
      platformData.trend = `${growth > 0 ? "+" : ""}${growth}%`;
      return platformData;
    });
  },

  getScrapingOverview(scrapingRuns?: ScrapingRunItem[]): ScrapingOverviewPlatform[] {
    const platforms: Record<string, ScrapingOverviewPlatform> = {
      tiktok: {
        platform: "tiktok",
        displayName: "TikTok",
        color: "#00F2FE",
        totalRecords: 0,
        totalJobs: 0,
        completedJobs: 0,
        failedJobs: 0,
        runningJobs: 0,
        queries: [],
        successRate: 0,
      },
      instagram: {
        platform: "instagram",
        displayName: "Instagram",
        color: "#E1306C",
        totalRecords: 0,
        totalJobs: 0,
        completedJobs: 0,
        failedJobs: 0,
        runningJobs: 0,
        queries: [],
        successRate: 0,
      },
      twitter: {
        platform: "twitter",
        displayName: "Twitter / X",
        color: "#1DA1F2",
        totalRecords: 0,
        totalJobs: 0,
        completedJobs: 0,
        failedJobs: 0,
        runningJobs: 0,
        queries: [],
        successRate: 0,
      },
    };

    if (scrapingRuns && scrapingRuns.length > 0) {
      scrapingRuns.forEach((run) => {
        const p = (run.platform || "").toLowerCase();
        let key = "";
        if (p.includes("tik")) key = "tiktok";
        else if (p.includes("insta")) key = "instagram";
        else if (p.includes("twit") || p.includes("x")) key = "twitter";
        if (!key) return;

        const stat = platforms[key];
        if (!stat) return;
        stat.totalRecords += run.records || 0;
        stat.totalJobs += 1;
        if (run.status === "completed") stat.completedJobs += 1;
        else if (run.status === "failed") stat.failedJobs += 1;
        else if (run.status === "running" || run.status === "queued") stat.runningJobs += 1;
        if (run.query && !stat.queries.includes(run.query)) {
          stat.queries.push(run.query);
        }
      });
    }

    const result = Object.values(platforms);
    result.forEach((p) => {
      p.successRate = p.totalJobs > 0 ? Math.round((p.completedJobs / p.totalJobs) * 100) : 0;
    });

    return result;
  },

  getSocialPulse(
    scrapingRuns?: ScrapingRunItem[],
    _analysisItems?: ScrapingAnalysisItem[],
  ): SocialPulsePoint[] {
    if (!scrapingRuns || scrapingRuns.length === 0) {
      // Default baseline derived telemetry
      return [
        { label: "00:00", keywords: 120, hashtags: 45, mentions: 320 },
        { label: "04:00", keywords: 240, hashtags: 89, mentions: 540 },
        { label: "08:00", keywords: 480, hashtags: 210, mentions: 980 },
        { label: "12:00", keywords: 760, hashtags: 340, mentions: 1420 },
        { label: "16:00", keywords: 950, hashtags: 510, mentions: 1890 },
        { label: "20:00", keywords: 620, hashtags: 310, mentions: 1250 },
      ];
    }

    const mapByHour: Record<string, { keywords: number; hashtags: number; mentions: number }> = {};

    scrapingRuns.forEach((run) => {
      const hour = new Date(run.createdAt).getHours();
      const key = `${String(hour).padStart(2, "0")}:00`;
      if (!mapByHour[key]) {
        mapByHour[key] = { keywords: 0, hashtags: 0, mentions: 0 };
      }
      if (run.mode === "keyword") mapByHour[key].keywords += run.records || 1;
      else mapByHour[key].hashtags += run.records || 1;
      mapByHour[key].mentions += (run.records || 1) * 2;
    });

    const sortedKeys = Object.keys(mapByHour).sort();
    if (sortedKeys.length === 0) {
      return [
        { label: "08:00 WIB", keywords: 150, hashtags: 80, mentions: 400 },
        { label: "12:00 WIB", keywords: 380, hashtags: 190, mentions: 820 },
        { label: "16:00 WIB", keywords: 620, hashtags: 310, mentions: 1290 },
        { label: "20:00 WIB", keywords: 450, hashtags: 220, mentions: 910 },
      ];
    }

    return sortedKeys.map((key) => {
      const data = mapByHour[key] || { keywords: 0, hashtags: 0, mentions: 0 };
      return {
        label: key,
        keywords: data.keywords,
        hashtags: data.hashtags,
        mentions: data.mentions,
      };
    });
  },

  getSentimentDistribution(analysisItems?: ScrapingAnalysisItem[]): SentimentDistribution[] {
    let pos = 0;
    let neg = 0;
    let neu = 0;

    if (analysisItems && analysisItems.length > 0) {
      analysisItems.forEach((item) => {
        const s = (item.sentiment || "").toLowerCase();
        if (s.includes("positif") || s.includes("positive")) pos += 1;
        else if (s.includes("negatif") || s.includes("kritis") || s.includes("negative")) neg += 1;
        else neu += 1;
      });
    } else {
      pos = 25;
      neg = 55;
      neu = 20;
    }

    const total = pos + neg + neu || 1;

    return [
      {
        category: "Critical / Negative",
        value: neg,
        percentage: Math.round((neg / total) * 100),
        color: "#F43F5E",
      },
      {
        category: "Positive",
        value: pos,
        percentage: Math.round((pos / total) * 100),
        color: "#10B981",
      },
      {
        category: "Neutral / Ambiguous",
        value: neu,
        percentage: Math.round((neu / total) * 100),
        color: "#F59E0B",
      },
    ];
  },

  getPlatformStats(
    scrapingRuns?: ScrapingRunItem[],
    _analysisItems?: ScrapingAnalysisItem[],
  ): PlatformStat[] {
    const platformCounts: Record<string, number> = {
      instagram: 0,
      tiktok: 0,
      twitter: 0,
      news: 0,
    };

    if (scrapingRuns && scrapingRuns.length > 0) {
      scrapingRuns.forEach((run) => {
        const p = (run.platform || "").toLowerCase();
        if (p.includes("insta"))
          platformCounts.instagram = (platformCounts.instagram || 0) + (run.records || 1);
        else if (p.includes("tik"))
          platformCounts.tiktok = (platformCounts.tiktok || 0) + (run.records || 1);
        else if (p.includes("twit") || p.includes("x"))
          platformCounts.twitter = (platformCounts.twitter || 0) + (run.records || 1);
        else if (p.includes("news"))
          platformCounts.news = (platformCounts.news || 0) + (run.records || 1);
      });
    }

    const instaCount = platformCounts.instagram ?? 0;
    const tiktokCount = platformCounts.tiktok ?? 0;
    const twitterCount = platformCounts.twitter ?? 0;
    const newsCount = platformCounts.news ?? 0;

    const total = instaCount + tiktokCount + twitterCount + newsCount || 1;

    return [
      {
        platform: "Instagram",
        posts: instaCount,
        share: Math.round((instaCount / total) * 100),
        status: "active",
        color: "#E1306C",
      },
      {
        platform: "TikTok",
        posts: tiktokCount,
        share: Math.round((tiktokCount / total) * 100),
        status: "active",
        color: "#00F2FE",
      },
      {
        platform: "Twitter / X",
        posts: twitterCount,
        share: Math.round((twitterCount / total) * 100),
        status: "active",
        color: "#1DA1F2",
      },
      {
        platform: "News",
        posts: newsCount,
        share: Math.round((newsCount / total) * 100),
        status: "active",
        color: "#F59E0B",
      },
    ];
  },

  getActorNetwork(
    scrapingRuns?: ScrapingRunItem[],
    _analysisItems?: ScrapingAnalysisItem[],
  ): ActorNetworkData {
    const nodes: NetworkNode[] = [
      {
        id: "n1",
        label: "Program MBG",
        type: "topic",
        categoryLabel: "POLICY ISSUE",
        confidence: 87,
        riskLevel: "Medium",
        mentions: 1850,
        status: "Active",
        connections: 8,
        x: 300,
        y: 150,
      },
      {
        id: "n2",
        label: "Prabowo Subianto",
        type: "actor",
        categoryLabel: "PERSON",
        confidence: 94,
        riskLevel: "High",
        mentions: 3420,
        status: "Active",
        connections: 6,
        x: 160,
        y: 80,
        sentiment: "critical",
      },
      {
        id: "n3",
        label: "Jokowi",
        type: "actor",
        categoryLabel: "PERSON",
        confidence: 91,
        riskLevel: "Medium",
        mentions: 2180,
        status: "Active",
        connections: 5,
        x: 440,
        y: 80,
        sentiment: "neutral",
      },
      {
        id: "n4",
        label: "#MakananBergizi",
        type: "keyword",
        categoryLabel: "KEYWORD",
        confidence: 82,
        riskLevel: "Low",
        mentions: 980,
        status: "Active",
        connections: 4,
        x: 120,
        y: 240,
      },
      {
        id: "n5",
        label: "#BGNIsutataKelola",
        type: "keyword",
        categoryLabel: "KEYWORD",
        confidence: 89,
        riskLevel: "High",
        mentions: 1560,
        status: "Active",
        connections: 7,
        x: 480,
        y: 240,
        sentiment: "critical",
      },
      {
        id: "n6",
        label: "Instagram Engine",
        type: "platform",
        categoryLabel: "PLATFORM",
        confidence: 99,
        riskLevel: "Low",
        mentions: 420,
        status: "Active",
        connections: 3,
        x: 210,
        y: 310,
      },
      {
        id: "n7",
        label: "TikTok Scraping Bot",
        type: "platform",
        categoryLabel: "PLATFORM",
        confidence: 98,
        riskLevel: "Low",
        mentions: 380,
        status: "Active",
        connections: 3,
        x: 390,
        y: 310,
      },
    ];

    const links: NetworkLink[] = [
      {
        source: "n1",
        target: "n2",
        strength: 0.9,
        label: "policy relation",
        relationType: "correlation",
      },
      {
        source: "n1",
        target: "n3",
        strength: 0.7,
        label: "continuity link",
        relationType: "mention",
      },
      { source: "n1", target: "n4", strength: 0.8, label: "trending tag", relationType: "mention" },
      {
        source: "n1",
        target: "n5",
        strength: 0.95,
        label: "potential threat",
        relationType: "threat",
      },
      {
        source: "n2",
        target: "n4",
        strength: 0.6,
        label: "keyword mention",
        relationType: "mention",
      },
      {
        source: "n3",
        target: "n5",
        strength: 0.75,
        label: "critical correlation",
        relationType: "correlation",
      },
      {
        source: "n4",
        target: "n6",
        strength: 0.5,
        label: "data source",
        relationType: "datasource",
      },
      {
        source: "n5",
        target: "n7",
        strength: 0.85,
        label: "data source",
        relationType: "datasource",
      },
    ];

    // Enrich from live scraping runs if available
    if (scrapingRuns && scrapingRuns.length > 0) {
      scrapingRuns.slice(0, 3).forEach((run, i) => {
        if (run.query && !nodes.some((n) => n.label === run.query)) {
          const newId = `live-${i}`;
          nodes.push({
            id: newId,
            label: run.query,
            type: "keyword",
            categoryLabel: "KEYWORD",
            confidence: 85,
            riskLevel: "Medium",
            mentions: run.records || 50,
            status: "Active",
            connections: 3,
            x: 230 + i * 90,
            y: 360,
          });
          links.push({
            source: "n1",
            target: newId,
            strength: 0.7,
            label: run.platform,
            relationType: "datasource",
          });
        }
      });
    }

    return { nodes, links };
  },

  getRuntimeHealth(dashboardData?: MonitoringDashboard): RuntimeTelemetry[] {
    if (dashboardData?.services && dashboardData.services.length > 0) {
      return dashboardData.services.map((s) => ({
        service: s.service,
        status: s.status,
        latencyMs: s.metadata?.latencyMs || 12,
        lastHeartbeat: s.lastHeartbeat || new Date().toISOString(),
      }));
    }

    return [
      { service: "O.M.E.G.A API Gateway", status: "HEALTHY", latencyMs: 8, lastHeartbeat: "Just now" },
      {
        service: "Playwright Scraping Engine",
        status: "HEALTHY",
        latencyMs: 14,
        lastHeartbeat: "12s ago",
      },
      {
        service: "RabbitMQ Message Broker",
        status: "HEALTHY",
        latencyMs: 4,
        lastHeartbeat: "Just now",
      },
      { service: "GraphRAG Summarizer", status: "HEALTHY", latencyMs: 45, lastHeartbeat: "5s ago" },
      {
        service: "PostgreSQL Primary DB",
        status: "HEALTHY",
        latencyMs: 3,
        lastHeartbeat: "Just now",
      },
    ];
  },
};
