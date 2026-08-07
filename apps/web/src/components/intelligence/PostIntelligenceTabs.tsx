"use client";

import { BarChart3, FileText } from "lucide-react";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import type { ActorNetworkData, NetworkNode } from "../../features/dashboard/adapters/visualizationAdapter";
import { NetworkGraph } from "../../features/dashboard/components/NetworkGraph";

export interface PostIntelligenceData {
  id: string;
  platform: string;
  author: string;
  caption: string;
  url?: string | null;
  postedAt?: string | null;
  topic?: string | null;
  keywords?: string[];
  engagement: {
    likes: number;
    comments: number;
    views: number;
    shares: number;
  };
}

export function PostIntelligenceTabs({
  children,
  post,
}: {
  children: ReactNode;
  post: PostIntelligenceData;
}) {
  const [tab, setTab] = useState<"post" | "graph">("post");
  const graph = useMemo(
    () => (tab === "graph" ? buildPostIntelligenceGraph(post) : EMPTY_GRAPH),
    [post, tab],
  );

  return (
    <div>
      <div
        className="grid grid-cols-2 border-b border-border bg-muted/20 p-1"
        role="tablist"
        aria-label="Detail postingan dan intelligence graph"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "post"}
          onClick={() => setTab("post")}
          className={`flex items-center justify-center gap-2 rounded px-3 py-2 text-xs font-semibold transition ${
            tab === "post" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"
          }`}
        >
          <FileText className="h-3.5 w-3.5" />
          Detail Postingan
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "graph"}
          onClick={() => setTab("graph")}
          className={`flex items-center justify-center gap-2 rounded px-3 py-2 text-xs font-semibold transition ${
            tab === "graph" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"
          }`}
        >
          <BarChart3 className="h-3.5 w-3.5" />
          Intelligence Graph
        </button>
      </div>
      {tab === "post" ? children : <NetworkGraph data={graph} height={700} />}
    </div>
  );
}

const EMPTY_GRAPH: ActorNetworkData = { nodes: [], links: [] };

export function buildPostIntelligenceGraph(post: PostIntelligenceData): ActorNetworkData {
  const platform = displayPlatform(post.platform);
  const author = post.author.trim() || platform;
  const caption = post.caption.trim() || "Caption tidak tersedia";
  const totalEngagement = Object.values(post.engagement).reduce(
    (total, value) => total + safeMetric(value),
    0,
  );
  const confidence = Math.min(
    99,
    70 + Number(Boolean(post.author)) * 6 + Number(Boolean(post.caption)) * 8 + Number(Boolean(post.url)) * 6,
  );
  const sourceMetadata = post.url ? { source: post.url } : {};
  const updateMetadata = post.postedAt ? { lastUpdate: post.postedAt } : {};
  const firstSeenMetadata = post.postedAt ? { firstSeen: post.postedAt } : {};
  const nodes: NetworkNode[] = [
    {
      id: `${post.id}-platform`,
      label: platform,
      type: "platform",
      categoryLabel: "PLATFORM",
      confidence: 99,
      riskLevel: "Low",
      mentions: 1,
      connections: 1,
      status: "Active",
      summary: `Platform sumber postingan: ${platform}.`,
      ...sourceMetadata,
      ...updateMetadata,
    },
    {
      id: `${post.id}-author`,
      label: author,
      type: "actor",
      categoryLabel: "MEDIA",
      confidence,
      riskLevel: post.engagement.comments > 1_000 ? "High" : "Medium",
      mentions: 1,
      engagement: totalEngagement,
      connections: 2,
      status: "Active",
      summary: `Akun atau media penerbit postingan di ${platform}.`,
      ...sourceMetadata,
      ...updateMetadata,
    },
    {
      id: `${post.id}-post`,
      label: shorten(caption, 54),
      type: "topic",
      categoryLabel: "POLICY ISSUE",
      confidence,
      riskLevel: post.engagement.comments > 1_000 ? "High" : "Medium",
      mentions: 1,
      engagement: totalEngagement,
      connections: 6,
      status: "Active",
      summary: caption,
      ...sourceMetadata,
      ...firstSeenMetadata,
      ...updateMetadata,
    },
  ];
  const links: ActorNetworkData["links"] = [
    {
      source: `${post.id}-author`,
      target: `${post.id}-platform`,
      strength: 0.95,
      label: "media platform",
      relationType: "datasource",
    },
    {
      source: `${post.id}-post`,
      target: `${post.id}-author`,
      strength: 0.95,
      label: "dipublikasikan oleh",
      relationType: "mention",
    },
  ];

  const terms = uniqueTerms([post.topic ?? "", ...(post.keywords ?? [])]).slice(0, 8);
  for (const [index, term] of terms.entries()) {
    const id = `${post.id}-keyword-${index}`;
    nodes.push({
      id,
      label: term,
      type: "keyword",
      categoryLabel: "KEYWORD",
      confidence,
      riskLevel: "Medium",
      mentions: 1,
      connections: 1,
      status: "Active",
      summary: `Kata kunci atau topik yang menghubungkan postingan ini: ${term}.`,
      ...sourceMetadata,
      ...updateMetadata,
    });
    links.push({
      source: id,
      target: `${post.id}-post`,
      strength: 0.82,
      label: "keyword posting",
      relationType: "same_keyword",
    });
  }

  const metrics = [
    ["Likes", post.engagement.likes],
    ["Komentar", post.engagement.comments],
    ["Views", post.engagement.views],
    ["Share", post.engagement.shares],
  ] as const;
  for (const [index, [label, value]] of metrics.entries()) {
    const id = `${post.id}-metric-${index}`;
    nodes.push({
      id,
      label: `${label}: ${safeMetric(value).toLocaleString("id-ID")}`,
      type: "keyword",
      categoryLabel: "KEYWORD",
      confidence: 99,
      riskLevel: "Low",
      mentions: safeMetric(value),
      connections: 1,
      status: "Active",
      summary: `${label} terbaru yang tersimpan untuk postingan ini.`,
      ...sourceMetadata,
      ...updateMetadata,
    });
    links.push({
      source: id,
      target: `${post.id}-post`,
      strength: 0.7,
      label: "engagement terbaru",
      relationType: "correlation",
    });
  }

  return { nodes, links };
}

function uniqueTerms(values: string[]): string[] {
  const terms = new Map<string, string>();
  for (const value of values) {
    const clean = value.replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = clean.toLocaleLowerCase("id-ID");
    if (!terms.has(key)) terms.set(key, clean);
  }
  return [...terms.values()];
}

function safeMetric(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function shorten(value: string, maximum: number): string {
  return value.length <= maximum ? value : `${value.slice(0, maximum - 1).trimEnd()}…`;
}

function displayPlatform(value: string): string {
  const normalized = value.toLocaleLowerCase("id-ID");
  if (normalized.includes("insta")) return "Instagram";
  if (normalized.includes("tik")) return "TikTok";
  if (normalized.includes("twit") || normalized === "x") return "X / Twitter";
  if (normalized.includes("news")) return "News";
  return value || "Platform";
}
