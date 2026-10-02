"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  BrainCircuit,
  Building2,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Gauge,
  Hand,
  Hash,
  Layers,
  LocateFixed,
  Lock,
  MapPin,
  Maximize2,
  MousePointer2,
  Newspaper,
  RotateCcw,
  Search,
  Server,
  Shield,
  SlidersHorizontal,
  User,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { ActorNetworkData, NetworkLink, NetworkNode } from "../adapters/visualizationAdapter";
import { EntityDetailPanel } from "./EntityDetailPanel";

export interface NetworkGraphProps {
  data: ActorNetworkData;
  height?: number;
}

type VisualKind =
  | "person"
  | "issue"
  | "keyword"
  | "platform"
  | "media"
  | "organization"
  | "government"
  | "hashtag"
  | "location"
  | "news"
  | "ai";

type PositionedNode = NetworkNode & {
  vx: number;
  vy: number;
  visualKind: VisualKind;
  radius: number;
  weight: number;
};

const VIEWBOX_WIDTH = 1400;
const VIEWBOX_HEIGHT = 820;
const MIN_GRAPH_HEIGHT = 700;
const LARGE_GRAPH_NODE_THRESHOLD = 250;
const LARGE_GRAPH_EDGE_THRESHOLD = 600;
const NODE_STYLE = {
  person: { label: "Person", color: "#ff3d71", icon: User },
  issue: { label: "Issue", color: "#3b82f6", icon: AlertTriangle },
  keyword: { label: "Keyword", color: "#f59e0b", icon: Hash },
  platform: { label: "Platform", color: "#10b981", icon: Server },
  media: { label: "Media", color: "#a855f7", icon: Newspaper },
  organization: { label: "Organization", color: "#06b6d4", icon: Building2 },
  government: { label: "Government", color: "#eab308", icon: Shield },
  hashtag: { label: "Hashtag", color: "#f97316", icon: Hash },
  location: { label: "Location", color: "#ec4899", icon: MapPin },
  news: { label: "News", color: "#f8fafc", icon: Newspaper },
  ai: { label: "AI Summary", color: "#34d399", icon: BrainCircuit },
} satisfies Record<VisualKind, { label: string; color: string; icon: React.ElementType }>;

const EDGE_UNKNOWN = { label: "Unknown", color: "#94a3b8" };

const EDGE_STYLE: Record<string, { label: string; color: string }> = {
  mention: { label: "Mention", color: "#10b981" },
  datasource: { label: "Data Source", color: "#10b981" },
  correlation: { label: "Same Topic", color: "#f59e0b" },
  threat: { label: "Threat", color: "#ef4444" },
  reply: { label: "Reply", color: "#3b82f6" },
  retweet: { label: "Retweet", color: "#06b6d4" },
  same_keyword: { label: "Same Keyword", color: "#f97316" },
  media_quote: { label: "Media Quote", color: "#a855f7" },
  government_relation: { label: "Government", color: "#eab308" },
  unknown: EDGE_UNKNOWN,
};

function classifyNode(node: NetworkNode): VisualKind {
  const label = `${node.label} ${node.categoryLabel ?? ""}`.toLowerCase();
  if (node.type === "platform") return "platform";
  if (node.type === "keyword") return label.includes("#") ? "hashtag" : "keyword";
  if (node.type === "topic") return "issue";
  if (label.includes("media")) return "media";
  if (label.includes("news") || label.includes("detik") || label.includes("kompas")) return "media";
  if (label.includes("polri") || label.includes("tni") || label.includes("kementerian")) {
    return "government";
  }
  return "person";
}

function edgeVisual(link: NetworkLink) {
  const relation = (link.relationType ?? "mention").toLowerCase();
  return EDGE_STYLE[relation] ?? EDGE_UNKNOWN;
}

function compactNumber(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

function buildLayout(nodes: NetworkNode[]): PositionedNode[] {
  type Lane = "issues" | "keywords" | "sources" | "context" | "platforms";
  const laneFor = (kind: VisualKind): Lane => {
    if (kind === "issue") return "issues";
    if (kind === "keyword" || kind === "hashtag") return "keywords";
    if (kind === "platform") return "platforms";
    if (kind === "media" || kind === "news" || kind === "person") return "sources";
    return "context";
  };
  const laneColumns: Record<Lane, number> = {
    issues: 5,
    keywords: 6,
    sources: 5,
    context: 5,
    platforms: 4,
  };
  const laneOrder: Lane[] = ["issues", "keywords", "sources", "context", "platforms"];
  const grouped = new Map<Lane, Array<NetworkNode & { visualKind: VisualKind }>>();

  for (const node of nodes) {
    const visualKind = classifyNode(node);
    const lane = laneFor(visualKind);
    const current = grouped.get(lane) ?? [];
    current.push({ ...node, visualKind });
    grouped.set(lane, current);
  }

  const rowGap = 88;
  const laneGap = 28;
  let cursorY = 94;
  const raw: PositionedNode[] = [];
  for (const lane of laneOrder) {
    const entries = grouped.get(lane) ?? [];
    if (entries.length === 0) continue;
    const columns = Math.min(laneColumns[lane], entries.length);
    const rows = Math.ceil(entries.length / columns);
    entries.forEach((node, index) => {
      const row = Math.floor(index / columns);
      const entriesInRow = Math.min(columns, entries.length - row * columns);
      const column = index % columns;
      const availableWidth = VIEWBOX_WIDTH - 300;
      const spacing = entriesInRow > 1 ? availableWidth / (entriesInRow - 1) : 0;
      const weight = Math.max(1, node.engagement ?? node.mentions ?? node.connections ?? 1);
      raw.push({
        ...node,
        weight,
        radius: Math.min(48, 26 + Math.sqrt(weight) * 3),
        vx: entriesInRow === 1 ? VIEWBOX_WIDTH / 2 : 150 + column * spacing,
        vy: cursorY + row * rowGap,
      });
    });
    cursorY += rows * rowGap + laneGap;
  }

  const maxY = Math.max(...raw.map((node) => node.vy), 1);
  if (maxY > VIEWBOX_HEIGHT - 72) {
    const scale = (VIEWBOX_HEIGHT - 150) / Math.max(maxY - 76, 1);
    for (const node of raw) node.vy = 76 + (node.vy - 76) * scale;
  }
  return raw;
}

function relationPath(source: PositionedNode, target: PositionedNode, offset: number) {
  const dx = target.vx - source.vx;
  const dy = target.vy - source.vy;
  const midX = (source.vx + target.vx) / 2;
  const midY = (source.vy + target.vy) / 2;
  const curve = Math.min(120, Math.max(-120, (dx + dy) * 0.08 + offset));
  const controlX = midX - dy * 0.12;
  const controlY = midY + dx * 0.12 + curve;
  return `M ${source.vx} ${source.vy} Q ${controlX} ${controlY} ${target.vx} ${target.vy}`;
}

function NetworkNodeCapsule({
  node,
  focused,
  dimmed,
  hideLabel,
  lightweight,
  selected,
  onSelect,
  onExpand,
  onHover,
  onLeave,
}: {
  node: PositionedNode;
  focused: boolean;
  dimmed: boolean;
  hideLabel: boolean;
  lightweight: boolean;
  selected: boolean;
  onSelect: () => void;
  onExpand: () => void;
  onHover: () => void;
  onLeave: () => void;
}) {
  const style = NODE_STYLE[node.visualKind];
  const Icon = style.icon;
  const engagementScale = Math.min(28, Math.log10(node.weight + 1) * 9);
  const width = Math.min(214, Math.max(118, 92 + node.label.length * 5 + engagementScale));
  const height = 58 + Math.min(12, engagementScale * 0.35);

  if (lightweight) {
    const radius = Math.min(16, Math.max(7, node.radius * 0.34));
    return (
      <g
        transform={`translate(${node.vx} ${node.vy})`}
        opacity={dimmed ? 0.16 : 1}
        onMouseEnter={onHover}
        onMouseLeave={onLeave}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onDoubleClick={(event) => {
          event.stopPropagation();
          onExpand();
        }}
      >
        <circle
          r={selected || focused ? radius + 3 : radius}
          fill={style.color}
          fillOpacity={selected || focused ? 0.95 : 0.72}
          stroke={selected ? "#ffffff" : `${style.color}cc`}
          strokeWidth={selected ? 2.5 : 1}
        />
        {!hideLabel && (focused || selected) ? (
          <text
            x={radius + 7}
            y={4}
            fill="var(--text-primary-token)"
            stroke="rgba(2,6,23,.9)"
            strokeWidth="3"
            paintOrder="stroke"
            className="pointer-events-none select-none text-[11px] font-bold"
          >
            {node.label.length > 24 ? `${node.label.slice(0, 23)}...` : node.label}
          </text>
        ) : null}
      </g>
    );
  }

  return (
    <g
      transform={`translate(${node.vx - width / 2} ${node.vy - height / 2})`}
      opacity={dimmed ? 0.18 : 1}
      className="transition-opacity duration-300"
      onMouseEnter={onHover}
      onMouseLeave={onLeave}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onExpand();
      }}
    >
      {focused ? (
        <motion.rect
          x={-12}
          y={-12}
          width={width + 24}
          height={height + 24}
          rx={24}
          fill={style.color}
          opacity={0.18}
          animate={{ opacity: [0.14, 0.34, 0.14], scale: [1, 1.04, 1] }}
          transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
        />
      ) : null}
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        rx={18}
        fill="rgba(8, 12, 27, 0.92)"
        stroke={selected ? style.color : `${style.color}88`}
        strokeWidth={selected ? 2.2 : 1.2}
        filter={focused || selected ? `url(#glow-${node.visualKind})` : undefined}
      />
      <rect
        x={8}
        y={8}
        width={42}
        height={42}
        rx={14}
        fill={`${style.color}22`}
        stroke={`${style.color}55`}
      />
      <foreignObject x={17} y={17} width={24} height={24}>
        <div className="flex h-6 w-6 items-center justify-center" style={{ color: style.color }}>
          <Icon className="h-5 w-5" />
        </div>
      </foreignObject>
      {!hideLabel ? (
        <>
          <text
            x={60}
            y={25}
            fill="var(--text-primary-token)"
            className="pointer-events-none select-none text-[12px] font-bold"
          >
            {node.label.length > 18 ? `${node.label.slice(0, 17)}...` : node.label}
          </text>
          <text
            x={60}
            y={41}
            fill="var(--text-secondary-token)"
            className="pointer-events-none select-none text-[8px] uppercase tracking-[0.18em]"
          >
            {style.label} / {node.connections} rel
          </text>
        </>
      ) : null}
      <g transform={`translate(${width - 36} -9)`}>
        <rect width={33} height={16} rx={5} fill="rgba(2,6,23,.95)" stroke={style.color} />
        <text
          x={16.5}
          y={11}
          textAnchor="middle"
          fill={style.color}
          className="select-none text-[8px] font-bold"
        >
          {node.confidence ?? 88}%
        </text>
      </g>
    </g>
  );
}

export function NetworkGraph({ data, height = MIN_GRAPH_HEIGHT }: NetworkGraphProps) {
  const [selectedNode, setSelectedNode] = useState<NetworkNode | null>(null);
  const [hoveredNode, setHoveredNode] = useState<NetworkNode | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [searchTerm, setSearchTerm] = useState("");
  const [hideLabel, setHideLabel] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [showLegend, setShowLegend] = useState(true);
  const [platformFilter, setPlatformFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState<"all" | VisualKind>("all");
  const [interactionMode, setInteractionMode] = useState<"pointer" | "pan">("pointer");
  const [layoutLocked, setLayoutLocked] = useState(false);
  const [expandedCluster, setExpandedCluster] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [fullDetailMode, setFullDetailMode] = useState(false);

  const svgRef = useRef<SVGSVGElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const isDragging = useRef(false);
  const dragStart = useRef({ x: 0, y: 0 });
  const panFrame = useRef<number | null>(null);
  const pendingPanOffset = useRef<{ x: number; y: number } | null>(null);

  useEffect(
    () => () => {
      if (panFrame.current !== null) cancelAnimationFrame(panFrame.current);
    },
    [],
  );

  const { nodes = [], links = [] } = data;
  const graphHeight = Math.max(height, MIN_GRAPH_HEIGHT);
  const largeGraph =
    nodes.length > LARGE_GRAPH_NODE_THRESHOLD || links.length > LARGE_GRAPH_EDGE_THRESHOLD;
  const lightweightMode = largeGraph && !fullDetailMode;
  const positionedNodes = useMemo(() => buildLayout(nodes), [nodes]);
  const nodeById = useMemo(
    () => new Map(positionedNodes.map((node) => [node.id, node])),
    [positionedNodes],
  );
  const activeFocus = hoveredNode || selectedNode;
  const normalizedSearch = searchTerm.trim().toLowerCase();
  const adjacency = useMemo(() => {
    const index = new Map<string, Set<string>>();
    for (const link of links) {
      const sourceNeighbors = index.get(link.source) ?? new Set<string>();
      sourceNeighbors.add(link.target);
      index.set(link.source, sourceNeighbors);
      const targetNeighbors = index.get(link.target) ?? new Set<string>();
      targetNeighbors.add(link.source);
      index.set(link.target, targetNeighbors);
    }
    return index;
  }, [links]);

  const connectedNodeIds = useMemo(() => {
    const ids = new Set<string>();
    if (!activeFocus && !normalizedSearch) return ids;
    const focusIds = positionedNodes
      .filter((node) => {
        if (activeFocus?.id === node.id) return true;
        return normalizedSearch ? node.label.toLowerCase().includes(normalizedSearch) : false;
      })
      .map((node) => node.id);
    for (const id of focusIds) {
      ids.add(id);
      for (const neighbor of adjacency.get(id) ?? []) ids.add(neighbor);
    }
    return ids;
  }, [activeFocus, adjacency, normalizedSearch, positionedNodes]);

  const visibleNodes = useMemo(() => {
    let filtered = positionedNodes;
    if (platformFilter !== "all") {
      const platformIds = positionedNodes
        .filter(
          (node) =>
            node.visualKind === "platform" &&
            node.label.toLowerCase().includes(platformFilter.toLowerCase()),
        )
        .map((node) => node.id);
      if (platformIds.length > 0) {
        const allowed = new Set(platformIds);
        for (const platformId of platformIds) {
          for (const neighbor of adjacency.get(platformId) ?? []) allowed.add(neighbor);
        }
        filtered = filtered.filter((node) => allowed.has(node.id));
      }
    }
    if (kindFilter !== "all") {
      filtered = filtered.filter((node) => node.visualKind === kindFilter);
    }
    if (expandedCluster && selectedNode) {
      const cluster = new Set([selectedNode.id]);
      for (const neighbor of adjacency.get(selectedNode.id) ?? []) cluster.add(neighbor);
      filtered = filtered.filter((node) => cluster.has(node.id));
    }
    return filtered;
  }, [adjacency, expandedCluster, kindFilter, platformFilter, positionedNodes, selectedNode]);

  const visibleNodeIds = useMemo(
    () => new Set(visibleNodes.map((node) => node.id)),
    [visibleNodes],
  );
  const visibleLinks = useMemo(
    () =>
      links.filter((link) => visibleNodeIds.has(link.source) && visibleNodeIds.has(link.target)),
    [links, visibleNodeIds],
  );
  const selectedConnectedNodes = useMemo(() => {
    if (!selectedNode) return [];
    const connected = adjacency.get(selectedNode.id) ?? new Set<string>();
    return nodes.filter((node) => connected.has(node.id));
  }, [adjacency, nodes, selectedNode]);

  const { topConnected, topKeyword, topMedia, avgConfidence } = useMemo(() => {
    let mostConnected: PositionedNode | undefined;
    let firstKeyword: PositionedNode | undefined;
    let firstMedia: PositionedNode | undefined;
    let confidenceTotal = 0;
    for (const node of positionedNodes) {
      if (!mostConnected || node.connections > mostConnected.connections) mostConnected = node;
      if (!firstKeyword && node.visualKind === "keyword") firstKeyword = node;
      if (!firstMedia && node.visualKind === "media") firstMedia = node;
      confidenceTotal += node.confidence ?? 88;
    }
    return {
      topConnected: mostConnected,
      topKeyword: firstKeyword,
      topMedia: firstMedia ?? mostConnected,
      avgConfidence: positionedNodes.length
        ? Math.round(confidenceTotal / positionedNodes.length)
        : 0,
    };
  }, [positionedNodes]);
  const totalRelations = links.length;
  const threatLevel =
    links.some((link) => link.relationType === "threat") || avgConfidence < 70
      ? "Elevated"
      : "Guarded";

  const handleZoomIn = () => setZoomLevel((z) => Math.min(z + 0.18, 2.4));
  const handleZoomOut = () => setZoomLevel((z) => Math.max(z - 0.18, 0.48));
  const handleReset = () => {
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
    setSelectedNode(null);
    setHoveredNode(null);
    setSearchTerm("");
    setKindFilter("all");
    setPlatformFilter("all");
    setExpandedCluster(false);
    setFullDetailMode(false);
  };
  const handleFullscreen = () => frameRef.current?.requestFullscreen?.();

  const handleExport = async () => {
    const svg = svgRef.current;
    if (!svg) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svg);
    const svgBlob = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = VIEWBOX_WIDTH;
      canvas.height = VIEWBOX_HEIGHT;
      const context = canvas.getContext("2d");
      if (!context) {
        URL.revokeObjectURL(url);
        return;
      }
      context.fillStyle = "#020617";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0);
      const link = document.createElement("a");
      link.href = canvas.toDataURL("image/png");
      link.download = "sios-tactical-intelligence-map.png";
      link.click();
      URL.revokeObjectURL(url);
    };
    image.onerror = () => URL.revokeObjectURL(url);
    image.src = url;
  };

  const handleMouseDown = (event: React.MouseEvent) => {
    if (interactionMode !== "pan" || layoutLocked) return;
    const tagName = (event.target as HTMLElement).tagName.toLowerCase();
    if (tagName !== "svg" && tagName !== "rect") return;
    isDragging.current = true;
    dragStart.current = { x: event.clientX - panOffset.x, y: event.clientY - panOffset.y };
  };
  const handleMouseMove = (event: React.MouseEvent) => {
    if (!isDragging.current) return;
    pendingPanOffset.current = {
      x: event.clientX - dragStart.current.x,
      y: event.clientY - dragStart.current.y,
    };
    if (panFrame.current !== null) return;
    panFrame.current = requestAnimationFrame(() => {
      if (pendingPanOffset.current) setPanOffset(pendingPanOffset.current);
      pendingPanOffset.current = null;
      panFrame.current = null;
    });
  };
  const handleMouseUp = () => {
    isDragging.current = false;
  };
  const handleWheel = (event: React.WheelEvent) => {
    event.preventDefault();
    setZoomLevel((current) =>
      Math.min(2.4, Math.max(0.48, current + (event.deltaY < 0 ? 0.1 : -0.1))),
    );
  };

  return (
    <div
      ref={frameRef}
      className="relative w-full overflow-hidden rounded-xl border border-border bg-[radial-gradient(circle_at_20%_20%,rgba(6,182,212,.08),transparent_30%),radial-gradient(circle_at_80%_10%,rgba(234,179,8,.08),transparent_28%),rgba(4,8,20,.96)] text-xs"
    >
      <div className="relative z-10 border-b border-border/70 bg-background/35 px-4 py-3 backdrop-blur-md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_18px_rgba(16,185,129,.9)]" />
              <h3 className="font-mono text-sm font-black uppercase tracking-[0.14em] text-foreground">
                Intelligence Graph Explorer
              </h3>
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                Entity Linking {avgConfidence}%
              </span>
              {largeGraph ? (
                <span className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                  {lightweightMode ? "Light Renderer" : "Full Detail Renderer"}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-muted-foreground">
              Actor, media, keyword, issue, and platform relationships from the active dataset.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
            {[
              ["Nodes", nodes.length],
              ["Relations", totalRelations],
              ["Updated", "Live"],
              ["Confidence", `${avgConfidence}%`],
              ["Platform", visibleNodes.filter((node) => node.visualKind === "platform").length],
              ["Threat", threatLevel],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-right font-mono"
              >
                <div className="text-[9px] uppercase tracking-[0.16em] text-muted-foreground">
                  {label}
                </div>
                <div className="mt-1 font-bold text-foreground">{value}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-[240px] flex-1 items-center gap-2 rounded-lg border border-border bg-background/70 px-3 py-2">
            <Search className="h-4 w-4 text-muted-foreground" />
            <input
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Search entities, for example Prabowo, Detik, or Tukin..."
              className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={platformFilter}
              onChange={(event) => setPlatformFilter(event.target.value)}
              className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none"
            >
              <option value="all">All Platforms</option>
              <option value="instagram">Instagram</option>
              <option value="tiktok">TikTok</option>
              <option value="twitter">Twitter/X</option>
              <option value="news">News</option>
            </select>
            {largeGraph ? (
              <GraphButton
                icon={Gauge}
                label={lightweightMode ? "Light Mode" : "Full Detail"}
                active={lightweightMode}
                onClick={() => setFullDetailMode((value) => !value)}
              />
            ) : null}
            <GraphButton icon={Download} label="Export PNG" onClick={handleExport} />
            <GraphButton icon={Maximize2} label="Fullscreen" onClick={handleFullscreen} />
            <GraphButton icon={RotateCcw} label="Reset Layout" onClick={handleReset} />
            <GraphButton icon={LocateFixed} label="Auto Arrange" onClick={handleReset} />
            <GraphButton
              icon={Crosshair}
              label={focusMode ? "Focus On" : "Focus Off"}
              active={focusMode}
              onClick={() => setFocusMode((value) => !value)}
            />
            <GraphButton
              icon={showLegend ? Eye : EyeOff}
              label="Legend"
              active={showLegend}
              onClick={() => setShowLegend((value) => !value)}
            />
          </div>
        </div>
      </div>

      <div className="relative" style={{ minHeight: graphHeight }}>
        <div className="absolute left-3 top-3 z-20 flex flex-col gap-2 rounded-xl border border-border bg-background/75 p-2 shadow-xl backdrop-blur-md">
          {(
            [
              {
                icon: MousePointer2,
                label: "Pointer",
                active: interactionMode === "pointer",
                onClick: () => setInteractionMode("pointer"),
              },
              {
                icon: Hand,
                label: "Pan",
                active: interactionMode === "pan",
                onClick: () => setInteractionMode("pan"),
              },
              { icon: ZoomIn, label: "Zoom In", onClick: handleZoomIn },
              { icon: ZoomOut, label: "Zoom Out", onClick: handleZoomOut },
              { icon: LocateFixed, label: "Fit Screen", onClick: handleReset },
              {
                icon: Lock,
                label: layoutLocked ? "Unlock Layout" : "Lock Layout",
                active: layoutLocked,
                onClick: () => setLayoutLocked((value) => !value),
              },
              {
                icon: Layers,
                label: expandedCluster ? "Show All Nodes" : "Expand Selected Cluster",
                active: expandedCluster,
                onClick: () => setExpandedCluster((value) => !value),
              },
              {
                icon: hideLabel ? EyeOff : Eye,
                label: hideLabel ? "Show Label" : "Hide Label",
                onClick: () => setHideLabel((value) => !value),
              },
              {
                icon: SlidersHorizontal,
                label: "Filters",
                active: showFilters,
                onClick: () => setShowFilters((value) => !value),
              },
            ] satisfies Array<{
              icon: React.ElementType;
              label: string;
              active?: boolean;
              onClick?: () => void;
            }>
          ).map(({ icon: Icon, label, active, onClick }) => (
            <button
              key={String(label)}
              type="button"
              onClick={onClick}
              className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
                active
                  ? "border-primary/50 bg-primary/15 text-primary"
                  : "border-transparent text-muted-foreground hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
              }`}
              title={String(label)}
            >
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>

        {showLegend ? (
          <div className="absolute right-4 top-4 z-20 grid max-w-sm grid-cols-2 gap-2 rounded-xl border border-border bg-background/75 p-3 font-mono text-[10px] shadow-xl backdrop-blur-md xl:grid-cols-3">
            {Object.entries(NODE_STYLE).map(([kind, style]) => {
              const Icon = style.icon;
              return (
                <div key={kind} className="flex items-center gap-1.5 text-muted-foreground">
                  <Icon className="h-3.5 w-3.5" style={{ color: style.color }} />
                  <span>{style.label}</span>
                </div>
              );
            })}
          </div>
        ) : null}

        {showFilters ? (
          <div className="absolute right-4 top-40 z-20 w-56 rounded-xl border border-border bg-background/90 p-3 shadow-xl backdrop-blur-md">
            <label className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
              Entity Type
            </label>
            <select
              value={kindFilter}
              onChange={(event) => setKindFilter(event.target.value as "all" | VisualKind)}
              className="mt-2 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none"
            >
              <option value="all">All Entities</option>
              {Object.entries(NODE_STYLE).map(([kind, style]) => (
                <option key={kind} value={kind}>
                  {style.label}
                </option>
              ))}
            </select>
            <p className="mt-2 text-[10px] leading-4 text-muted-foreground">
              Select a node, then use Expand Selected Cluster to inspect its direct relationships.
            </p>
          </div>
        ) : null}

        <svg
          ref={svgRef}
          viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
          className={`h-full min-h-[700px] w-full ${
            interactionMode === "pan" && !layoutLocked
              ? "cursor-grab active:cursor-grabbing"
              : "cursor-default"
          }`}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onWheel={handleWheel}
          onClick={() => setSelectedNode(null)}
          role="img"
          aria-label="Tactical intelligence relationship graph"
        >
          <defs>
            <pattern id="radar-grid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M48 0H0V48" fill="none" stroke="rgba(148,163,184,.14)" strokeWidth="1" />
              <circle cx="2" cy="2" r="1" fill="rgba(34,211,238,.18)" />
            </pattern>
            <radialGradient id="radar-vignette" cx="50%" cy="45%" r="72%">
              <stop offset="0%" stopColor="rgba(15,23,42,0)" />
              <stop offset="72%" stopColor="rgba(15,23,42,.22)" />
              <stop offset="100%" stopColor="rgba(0,0,0,.78)" />
            </radialGradient>
            {Object.entries(NODE_STYLE).map(([kind, style]) => (
              <filter key={kind} id={`glow-${kind}`} x="-80%" y="-80%" width="260%" height="260%">
                <feDropShadow
                  dx="0"
                  dy="0"
                  stdDeviation="5"
                  floodColor={style.color}
                  floodOpacity="0.42"
                />
                <feDropShadow
                  dx="0"
                  dy="12"
                  stdDeviation="12"
                  floodColor="#000000"
                  floodOpacity="0.55"
                />
              </filter>
            ))}
            {Object.entries(EDGE_STYLE).map(([kind, style]) => (
              <marker
                key={kind}
                id={`arrow-${kind}`}
                markerWidth="10"
                markerHeight="10"
                refX="9"
                refY="3"
                orient="auto"
                markerUnits="strokeWidth"
              >
                <path d="M0,0 L0,6 L9,3 z" fill={style.color} />
              </marker>
            ))}
          </defs>

          <rect width={VIEWBOX_WIDTH} height={VIEWBOX_HEIGHT} fill="url(#radar-grid)" />
          {!lightweightMode ? (
            <motion.circle
              cx={VIEWBOX_WIDTH / 2}
              cy={VIEWBOX_HEIGHT / 2}
              r="120"
              fill="none"
              stroke="rgba(34,211,238,.22)"
              strokeWidth="1"
              animate={{ r: [120, 430], opacity: [0.38, 0] }}
              transition={{ duration: 5.5, repeat: Infinity, ease: "linear" }}
            />
          ) : null}
          <line
            x1={VIEWBOX_WIDTH / 2}
            y1="0"
            x2={VIEWBOX_WIDTH / 2}
            y2={VIEWBOX_HEIGHT}
            stroke="rgba(234,179,8,.12)"
          />
          <line
            x1="0"
            y1={VIEWBOX_HEIGHT / 2}
            x2={VIEWBOX_WIDTH}
            y2={VIEWBOX_HEIGHT / 2}
            stroke="rgba(234,179,8,.12)"
          />
          <rect width={VIEWBOX_WIDTH} height={VIEWBOX_HEIGHT} fill="url(#radar-vignette)" />

          <g
            transform={`translate(${panOffset.x + (VIEWBOX_WIDTH * (1 - zoomLevel)) / 2}, ${
              panOffset.y + (VIEWBOX_HEIGHT * (1 - zoomLevel)) / 2
            }) scale(${zoomLevel})`}
          >
            {visibleLinks.map((link, index) => {
              const source = nodeById.get(link.source);
              const target = nodeById.get(link.target);
              if (!source || !target) return null;
              const hasExplicitFocus = Boolean(activeFocus || normalizedSearch);
              const focused =
                hasExplicitFocus &&
                connectedNodeIds.has(source.id) &&
                connectedNodeIds.has(target.id);
              const visual = edgeVisual(link);
              const opacity =
                hasExplicitFocus && (focusMode || normalizedSearch) && !focused
                  ? 0.05
                  : focused
                    ? Math.min(0.9, 0.28 + (link.strength || 1) * 0.24)
                    : Math.min(0.46, 0.16 + (link.strength || 1) * 0.1);

              if (lightweightMode) {
                return (
                  <line
                    key={`${link.source}-${link.target}-${index}`}
                    x1={source.vx}
                    y1={source.vy}
                    x2={target.vx}
                    y2={target.vy}
                    stroke={visual.color}
                    strokeWidth={focused ? 1.8 : 0.8}
                    opacity={opacity}
                  />
                );
              }

              const path = relationPath(source, target, (index % 5) * 9 - 18);
              const marker =
                Object.entries(EDGE_STYLE).find(([, item]) => item.color === visual.color)?.[0] ??
                "unknown";

              return (
                <g key={`${link.source}-${link.target}-${index}`} opacity={opacity}>
                  <path
                    id={`edge-${index}`}
                    d={path}
                    fill="none"
                    stroke={visual.color}
                    strokeWidth={focused ? 2.4 : 1.3}
                    strokeLinecap="round"
                    markerEnd={`url(#arrow-${marker})`}
                    className="transition-all duration-300"
                    style={{
                      filter: focused ? `drop-shadow(0 0 7px ${visual.color})` : undefined,
                    }}
                  />
                  {focused ? (
                    <motion.path
                      d={path}
                      fill="none"
                      stroke={visual.color}
                      strokeWidth="1"
                      strokeDasharray="10 18"
                      strokeLinecap="round"
                      initial={{ strokeDashoffset: 0 }}
                      animate={{ strokeDashoffset: -80 }}
                      transition={{ duration: 2.3, repeat: Infinity, ease: "linear" }}
                    />
                  ) : null}
                  {link.label && focused ? (
                    <text
                      dy="-6"
                      fill={visual.color}
                      className="pointer-events-none text-[9px] font-mono"
                    >
                      <textPath href={`#edge-${index}`} startOffset="48%">
                        {link.label}
                      </textPath>
                    </text>
                  ) : null}
                </g>
              );
            })}

            {visibleNodes.map((node) => {
              const matched = normalizedSearch
                ? node.label.toLowerCase().includes(normalizedSearch)
                : false;
              const focused =
                selectedNode?.id === node.id || hoveredNode?.id === node.id || matched;
              const dimmed =
                (focusMode || normalizedSearch.length > 0 || Boolean(activeFocus)) &&
                !connectedNodeIds.has(node.id) &&
                !focused;
              return (
                <NetworkNodeCapsule
                  key={node.id}
                  node={node}
                  lightweight={lightweightMode}
                  focused={focused}
                  selected={selectedNode?.id === node.id}
                  dimmed={dimmed}
                  hideLabel={hideLabel}
                  onSelect={() => setSelectedNode(node)}
                  onExpand={() => {
                    setSelectedNode(node);
                    setExpandedCluster(true);
                  }}
                  onHover={() => setHoveredNode(node)}
                  onLeave={() => setHoveredNode(null)}
                />
              );
            })}
          </g>
        </svg>

        <AnimatePresence>
          {hoveredNode ? (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              className="pointer-events-none absolute bottom-4 left-20 z-30 w-72 rounded-xl border border-border bg-background/90 p-3 shadow-2xl backdrop-blur-md"
            >
              <div className="font-bold text-foreground">{hoveredNode.label}</div>
              <div className="mt-1 text-muted-foreground">
                {NODE_STYLE[classifyNode(hoveredNode)].label} / Confidence{" "}
                {hoveredNode.confidence ?? 88}%
              </div>
              <p className="mt-2 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                {hoveredNode.summary ?? "Entity detected in the active intelligence dataset."}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-[10px]">
                <Metric
                  label="Engagement"
                  value={compactNumber(hoveredNode.engagement ?? hoveredNode.mentions ?? 0)}
                />
                <Metric
                  label="Source"
                  value={hoveredNode.source ?? hoveredNode.categoryLabel ?? "Dataset"}
                />
                <Metric label="First Seen" value={hoveredNode.firstSeen ?? "Dataset snapshot"} />
                <Metric label="Last Update" value={hoveredNode.lastUpdate ?? "Live"} />
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {selectedNode ? (
            <EntityDetailPanel
              node={selectedNode}
              onClose={() => setSelectedNode(null)}
              connectedNodes={selectedConnectedNodes}
              onSelectConnectedNode={(nodeId) => {
                const target = nodes.find((node) => node.id === nodeId);
                if (target) setSelectedNode(target);
              }}
            />
          ) : null}
        </AnimatePresence>
      </div>

      <div className="grid gap-2 border-t border-border/70 bg-background/40 p-3 font-mono text-[10px] backdrop-blur-md sm:grid-cols-2 lg:grid-cols-7">
        <Metric label="Top Connected Entity" value={topConnected?.label ?? "-"} />
        <Metric label="Top Influencer" value={topMedia?.label ?? "-"} />
        <Metric label="Most Mentioned Keyword" value={topKeyword?.label ?? "-"} />
        <Metric
          label="Highest Engagement"
          value={compactNumber(Math.max(...positionedNodes.map((node) => node.mentions ?? 0), 0))}
        />
        <Metric
          label="Most Active Platform"
          value={positionedNodes.find((node) => node.visualKind === "platform")?.label ?? "-"}
        />
        <Metric
          label="Most Shared Topic"
          value={positionedNodes.find((node) => node.visualKind === "issue")?.label ?? "-"}
        />
        <Metric label="AI Confidence" value={`${avgConfidence}%`} />
      </div>
    </div>
  );
}

function GraphButton({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: React.ElementType;
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-bold transition ${
        active
          ? "border-primary/60 bg-primary/15 text-primary"
          : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground"
      }`}
      title={label}
    >
      <Icon className="h-4 w-4" />
      <span className="hidden xl:inline">{label}</span>
    </button>
  );
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2">
      <div className="uppercase tracking-[0.14em] text-muted-foreground">{label}</div>
      <div className="mt-1 truncate font-bold text-foreground">{value}</div>
    </div>
  );
}
