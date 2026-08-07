"use client";

import { BarChart3, Layers3, Tags } from "lucide-react";
import { useMemo, useState } from "react";
import type {
  ActorNetworkData,
  NetworkLink,
  NetworkNode,
} from "../../features/dashboard/adapters/visualizationAdapter";
import { NetworkGraph } from "../../features/dashboard/components/NetworkGraph";
import type { PostIntelligenceData } from "./PostIntelligenceTabs";

export function PostCollectionIntelligence({
  posts,
  title = "Intelligence Graph Gabungan",
}: {
  posts: PostIntelligenceData[];
  title?: string;
}) {
  const [graphOpen, setGraphOpen] = useState(false);
  const keywords = useMemo(
    () => uniqueTerms(posts.flatMap((post) => post.keywords ?? [])),
    [posts],
  );
  const scopes = useMemo(
    () => [
      { key: "all", label: "Semua Keyword" },
      ...(keywords.length > 1
        ? keywords.map((keyword) => ({ key: normalizeTerm(keyword), label: keyword }))
        : []),
    ],
    [keywords],
  );
  const [scope, setScope] = useState("all");
  const activeScope = scopes.some((item) => item.key === scope) ? scope : "all";
  const activeLabel = scopes.find((item) => item.key === activeScope)?.label ?? "Semua Keyword";
  const scopedPosts = useMemo(
    () =>
      activeScope === "all"
        ? posts
        : posts.filter((post) =>
            (post.keywords ?? []).some((keyword) => normalizeTerm(keyword) === activeScope),
          ),
    [activeScope, posts],
  );
  const graph = useMemo(
    () => (graphOpen ? buildPostCollectionGraph(scopedPosts, activeLabel) : EMPTY_GRAPH),
    [activeLabel, graphOpen, scopedPosts],
  );

  if (posts.length < 2) return null;

  return (
    <section className="overflow-hidden rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <BarChart3 className="h-4 w-4 text-primary" />
            {title}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Hubungan platform, media, keyword, postingan, dan engagement dari {scopedPosts.length}
            {" "}postingan.
          </p>
        </div>
        <div className="flex rounded-md border border-border p-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={!graphOpen}
            onClick={() => setGraphOpen(false)}
            className={`flex items-center gap-2 rounded px-3 py-2 text-xs font-semibold transition ${
              !graphOpen
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted"
            }`}
          >
            <Layers3 className="h-3.5 w-3.5" />
            Ringkasan
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={graphOpen}
            onClick={() => setGraphOpen(true)}
            className={`flex items-center gap-2 rounded px-3 py-2 text-xs font-semibold transition ${
              graphOpen
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted"
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Intelligence Graph
          </button>
        </div>
      </div>

      {!graphOpen ? (
        <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
          <span>Graph belum dimuat agar halaman tetap ringan.</span>
          <span className="rounded border border-border px-2 py-1 font-mono text-foreground">
            {posts.length} posting
          </span>
        </div>
      ) : (
        <>
          {scopes.length > 1 ? (
            <div className="flex flex-wrap gap-2 border-y border-border p-3" role="tablist">
              {scopes.map((item) => {
                const active = item.key === activeScope;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setScope(item.key)}
                    className={`flex items-center gap-2 rounded border px-3 py-2 text-xs font-semibold transition ${
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {item.key === "all" ? (
                      <Layers3 className="h-3.5 w-3.5" />
                    ) : (
                      <Tags className="h-3.5 w-3.5" />
                    )}
                    {item.label}
                  </button>
                );
              })}
            </div>
          ) : null}
          <NetworkGraph data={graph} height={760} />
        </>
      )}
    </section>
  );
}

const EMPTY_GRAPH: ActorNetworkData = { nodes: [], links: [] };

export function buildPostCollectionGraph(
  posts: PostIntelligenceData[],
  scopeLabel = "Semua Keyword",
): ActorNetworkData {
  const nodes = new Map<string, NetworkNode>();
  const links = new Map<string, NetworkLink>();
  const totals = posts.reduce(
    (result, post) => ({
      likes: result.likes + safeMetric(post.engagement.likes),
      comments: result.comments + safeMetric(post.engagement.comments),
      views: result.views + safeMetric(post.engagement.views),
      shares: result.shares + safeMetric(post.engagement.shares),
    }),
    { likes: 0, comments: 0, views: 0, shares: 0 },
  );
  const totalEngagement = totals.likes + totals.comments + totals.views + totals.shares;
  const rootId = "collection-root";

  nodes.set(rootId, {
    id: rootId,
    label: scopeLabel,
    type: "topic",
    categoryLabel: "POLICY ISSUE",
    confidence: 95,
    riskLevel: totals.comments > 5_000 ? "High" : "Medium",
    mentions: posts.length,
    engagement: totalEngagement,
    connections: posts.length + 4,
    status: "Active",
    summary: `Graph gabungan ${posts.length} postingan untuk ${scopeLabel}.`,
  });

  for (const post of posts) {
    const platformLabel = displayPlatform(post.platform);
    const platformId = `platform-${slug(platformLabel)}`;
    const authorLabel = post.author.trim() || platformLabel;
    const authorId = `author-${slug(platformLabel)}-${slug(authorLabel)}`;
    const postId = `post-${slug(post.id)}`;
    const engagement = Object.values(post.engagement).reduce(
      (total, value) => total + safeMetric(value),
      0,
    );
    upsertNode(nodes, {
      id: platformId,
      label: platformLabel,
      type: "platform",
      categoryLabel: "PLATFORM",
      confidence: 99,
      riskLevel: "Low",
      mentions: 1,
      connections: 1,
      status: "Active",
      summary: `Platform sumber dalam graph ${scopeLabel}.`,
    });
    upsertNode(nodes, {
      id: authorId,
      label: authorLabel,
      type: "actor",
      categoryLabel: "MEDIA",
      confidence: 90,
      riskLevel: "Medium",
      mentions: 1,
      engagement,
      connections: 2,
      status: "Active",
      summary: `Media atau akun penerbit di ${platformLabel}.`,
      ...(post.url ? { source: post.url } : {}),
      ...(post.postedAt ? { lastUpdate: post.postedAt } : {}),
    });
    nodes.set(postId, {
      id: postId,
      label: shorten(post.caption.trim() || "Caption tidak tersedia", 58),
      type: "topic",
      categoryLabel: "POLICY ISSUE",
      confidence: 90,
      riskLevel: post.engagement.comments > 1_000 ? "High" : "Medium",
      mentions: 1,
      engagement,
      connections: 3 + (post.keywords?.length ?? 0),
      status: "Active",
      summary: post.caption.trim() || "Caption tidak tersedia",
      ...(post.url ? { source: post.url } : {}),
      ...(post.postedAt ? { firstSeen: post.postedAt, lastUpdate: post.postedAt } : {}),
    });
    setLink(links, postId, rootId, "bagian dataset", "correlation", 0.72);
    setLink(links, postId, authorId, "dipublikasikan oleh", "mention", 0.95);
    setLink(links, authorId, platformId, "media platform", "datasource", 0.95);

    for (const keyword of uniqueTerms([post.topic ?? "", ...(post.keywords ?? [])])) {
      const keywordId = `keyword-${slug(keyword)}`;
      upsertNode(nodes, {
        id: keywordId,
        label: keyword,
        type: "keyword",
        categoryLabel: "KEYWORD",
        confidence: 92,
        riskLevel: "Medium",
        mentions: 1,
        connections: 1,
        status: "Active",
        summary: `Keyword yang menghubungkan postingan dalam ${scopeLabel}.`,
      });
      setLink(links, keywordId, postId, "keyword posting", "same_keyword", 0.84);
    }
  }

  const metricValues = [
    ["Likes", totals.likes],
    ["Komentar", totals.comments],
    ["Views", totals.views],
    ["Share", totals.shares],
  ] as const;
  for (const [label, value] of metricValues) {
    const metricId = `metric-${slug(label)}`;
    nodes.set(metricId, {
      id: metricId,
      label: `${label}: ${value.toLocaleString("id-ID")}`,
      type: "keyword",
      categoryLabel: "KEYWORD",
      confidence: 99,
      riskLevel: "Low",
      mentions: value,
      connections: 1,
      status: "Active",
      summary: `Total ${label.toLocaleLowerCase("id-ID")} dari postingan dalam graph.`,
    });
    setLink(links, metricId, rootId, "engagement gabungan", "correlation", 0.78);
  }

  return { nodes: [...nodes.values()], links: [...links.values()] };
}

function upsertNode(nodes: Map<string, NetworkNode>, node: NetworkNode) {
  const current = nodes.get(node.id);
  if (!current) {
    nodes.set(node.id, node);
    return;
  }
  nodes.set(node.id, {
    ...current,
    mentions: (current.mentions ?? 0) + (node.mentions ?? 0),
    engagement: (current.engagement ?? 0) + (node.engagement ?? 0),
    connections: current.connections + node.connections,
  });
}

function setLink(
  links: Map<string, NetworkLink>,
  source: string,
  target: string,
  label: string,
  relationType: NonNullable<NetworkLink["relationType"]>,
  strength: number,
) {
  const key = `${source}|${target}|${relationType}`;
  if (!links.has(key)) links.set(key, { source, target, label, relationType, strength });
}

function uniqueTerms(values: string[]): string[] {
  const terms = new Map<string, string>();
  for (const value of values) {
    const clean = String(value).replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = normalizeTerm(clean);
    if (!terms.has(key)) terms.set(key, clean);
  }
  return [...terms.values()];
}

function normalizeTerm(value: string): string {
  return value
    .toLocaleLowerCase("id-ID")
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function slug(value: string): string {
  return normalizeTerm(value).replace(/\s+/g, "-") || "unknown";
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
