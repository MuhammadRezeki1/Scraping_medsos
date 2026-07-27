"use client";

import React, { useState, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  User,
  Shield,
  Hash,
  Server,
  Layers,
  Activity,
} from "lucide-react";
import type { ActorNetworkData, NetworkNode } from "../adapters/visualizationAdapter";
import { EntityDetailPanel } from "./EntityDetailPanel";

export interface NetworkGraphProps {
  data: ActorNetworkData;
  height?: number;
}

function getNodeColor(type: NetworkNode["type"]) {
  switch (type) {
    case "actor":
      return "#EF4444"; // Person Entity - Red / Orange
    case "topic":
      return "#3B82F6"; // Program / Issue Entity - Blue
    case "keyword":
      return "#F59E0B"; // Keyword / Hashtag Entity - Amber / Yellow
    case "platform":
      return "#10B981"; // Platform Actor - Green
    default:
      return "#3B82F6";
  }
}

function getEdgeColor(relationType?: string) {
  switch (relationType) {
    case "threat":
      return "#EF4444"; // Potential threat - Red
    case "correlation":
      return "#F97316"; // High correlation - Thick Orange
    case "datasource":
      return "#10B981"; // Data source - Green
    case "mention":
    default:
      return "#3B82F6"; // Mention - Solid Blue
  }
}

export function NetworkGraph({ data, height = 360 }: NetworkGraphProps) {
  const [selectedNode, setSelectedNode] = useState<NetworkNode | null>(null);
  const [hoveredNode, setHoveredNode] = useState<NetworkNode | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });

  const isDragging = useRef(false);
  const dragStart = useRef({ x: 0, y: 0 });

  const { nodes = [], links = [] } = data;
  const width = 650;

  // Active focus node (hovered or selected)
  const activeFocus = hoveredNode || selectedNode;

  // Connected nodes map for active focus
  const connectedNodeIds = new Set<string>();
  if (activeFocus) {
    connectedNodeIds.add(activeFocus.id);
    links.forEach((l) => {
      if (l.source === activeFocus.id) connectedNodeIds.add(l.target);
      if (l.target === activeFocus.id) connectedNodeIds.add(l.source);
    });
  }

  const handleZoomIn = () => setZoomLevel((z) => Math.min(z + 0.2, 2.0));
  const handleZoomOut = () => setZoomLevel((z) => Math.max(z - 0.2, 0.6));
  const handleReset = () => {
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
    setSelectedNode(null);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).tagName === "svg" || (e.target as HTMLElement).tagName === "rect") {
      isDragging.current = true;
      dragStart.current = { x: e.clientX - panOffset.x, y: e.clientY - panOffset.y };
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isDragging.current) {
      setPanOffset({
        x: e.clientX - dragStart.current.x,
        y: e.clientY - dragStart.current.y,
      });
    }
  };

  const handleMouseUp = () => {
    isDragging.current = false;
  };

  // Connected nodes array for selected node panel
  const selectedConnectedNodes = selectedNode
    ? nodes.filter(
        (n) =>
          n.id !== selectedNode.id &&
          links.some(
            (l) =>
              (l.source === selectedNode.id && l.target === n.id) ||
              (l.target === selectedNode.id && l.source === n.id)
          )
      )
    : [];

  return (
    <div className="w-full relative flex flex-col items-center select-none overflow-hidden rounded-xl border border-border bg-card/60">
      {/* Tactical Canvas Header & Zoom Toolbar */}
      <div className="w-full flex items-center justify-between p-3 border-b border-border/60 bg-muted/20 text-xs font-mono">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="font-bold text-foreground uppercase tracking-widest text-[11px]">
            TACTICAL INTELLIGENCE MAP
          </span>
          <span className="text-[10px] text-muted-foreground hidden sm:inline">
            ({nodes.length} Nodes · {links.length} Links)
          </span>
        </div>

        {/* Legend Pills */}
        <div className="hidden lg:flex items-center gap-3 text-[10px]">
          <div className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            <span className="text-muted-foreground">Person</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-blue-500" />
            <span className="text-muted-foreground">Issue</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            <span className="text-muted-foreground">Keyword</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="text-muted-foreground">Platform</span>
          </div>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1 bg-background border border-border rounded-lg p-0.5">
          <button
            type="button"
            onClick={handleZoomIn}
            className="p-1 text-muted-foreground hover:text-foreground hover:bg-accent/20 rounded"
            title="Zoom In"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            className="p-1 text-muted-foreground hover:text-foreground hover:bg-accent/20 rounded"
            title="Zoom Out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="p-1 text-muted-foreground hover:text-foreground hover:bg-accent/20 rounded"
            title="Reset View"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* SVG Interactive Canvas */}
      <div
        className="w-full relative cursor-grab active:cursor-grabbing overflow-hidden"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto max-h-[380px] overflow-visible"
        >
          <defs>
            <pattern id="tacticalGrid" width="20" height="20" patternUnits="userSpaceOnUse">
              <path
                d="M 20 0 L 0 0 0 20"
                fill="none"
                stroke="var(--border-default)"
                strokeWidth="0.4"
                opacity="0.3"
              />
            </pattern>
            <radialGradient id="nodeGlowRed" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#EF4444" stopOpacity="0.5" />
              <stop offset="100%" stopColor="#EF4444" stopOpacity="0.0" />
            </radialGradient>
            <radialGradient id="nodeGlowBlue" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.5" />
              <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.0" />
            </radialGradient>
          </defs>

          {/* Grid Background */}
          <rect width={width} height={height} fill="url(#tacticalGrid)" />

          {/* Zoom & Pan Group */}
          <g
            transform={`translate(${panOffset.x + (width * (1 - zoomLevel)) / 2}, ${
              panOffset.y + (height * (1 - zoomLevel)) / 2
            }) scale(${zoomLevel})`}
          >
            {/* Edge Lines */}
            {links.map((link, idx) => {
              const sourceNode = nodes.find((n) => n.id === link.source);
              const targetNode = nodes.find((n) => n.id === link.target);

              if (!sourceNode || !targetNode) return null;

              const isConnected =
                !activeFocus ||
                connectedNodeIds.has(sourceNode.id) && connectedNodeIds.has(targetNode.id);

              const strokeColor = getEdgeColor(link.relationType);
              const isThreat = link.relationType === "threat";
              const isCorrelation = link.relationType === "correlation";

              const x1 = sourceNode.x || 100;
              const y1 = sourceNode.y || 100;
              const x2 = targetNode.x || 200;
              const y2 = targetNode.y || 200;

              const midX = (x1 + x2) / 2;
              const midY = (y1 + y2) / 2;

              return (
                <g key={idx} opacity={isConnected ? 1 : 0.15} className="transition-opacity duration-300">
                  {/* Base Connection Line */}
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={strokeColor}
                    strokeWidth={isCorrelation ? 3 : 1.8}
                    strokeDasharray={isThreat ? "4 4" : "none"}
                  />

                  {/* Particle Flow Animation Dots along the edge */}
                  {isConnected && (
                    <motion.circle
                      r="2.5"
                      fill={strokeColor}
                      initial={{ cx: x1, cy: y1 }}
                      animate={{ cx: [x1, x2], cy: [y1, y2] }}
                      transition={{
                        duration: 2.5 + (idx % 3) * 0.5,
                        repeat: Infinity,
                        ease: "linear",
                      }}
                    />
                  )}

                  {/* Relationship Text Label */}
                  {link.label && (
                    <g transform={`translate(${midX}, ${midY})`}>
                      <rect
                        x="-30"
                        y="-7"
                        width="60"
                        height="12"
                        rx="3"
                        fill="var(--surface-card)"
                        stroke="var(--border-default)"
                        strokeWidth="0.5"
                        opacity="0.85"
                      />
                      <text
                        x="0"
                        y="2"
                        textAnchor="middle"
                        fill="var(--text-secondary-token)"
                        className="text-[8px] font-mono select-none font-semibold"
                      >
                        {link.label}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Nodes */}
            {nodes.map((node) => {
              const isSelected = selectedNode?.id === node.id;
              const isHovered = hoveredNode?.id === node.id;
              const isConnected = !activeFocus || connectedNodeIds.has(node.id);

              const nodeColor = getNodeColor(node.type);
              const categoryLabel =
                node.categoryLabel || node.type.toUpperCase();

              const nx = node.x || 100;
              const ny = node.y || 100;

              return (
                <g
                  key={node.id}
                  onClick={() => setSelectedNode(node)}
                  onMouseEnter={() => setHoveredNode(node)}
                  onMouseLeave={() => setHoveredNode(null)}
                  opacity={isConnected ? 1 : 0.2}
                  className="cursor-pointer transition-opacity duration-300"
                >
                  {/* Glowing Pulse Ring for active/selected nodes */}
                  {(isSelected || isHovered) && (
                    <motion.circle
                      cx={nx}
                      cy={ny}
                      r="28"
                      fill={node.type === "actor" ? "url(#nodeGlowRed)" : "url(#nodeGlowBlue)"}
                      animate={{ scale: [1, 1.25, 1], opacity: [0.6, 0.9, 0.6] }}
                      transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                    />
                  )}

                  {/* Main Node Shape */}
                  <motion.circle
                    cx={nx}
                    cy={ny}
                    r={isSelected ? 18 : 14}
                    fill={nodeColor}
                    stroke="var(--surface-card)"
                    strokeWidth="3"
                    whileHover={{ scale: 1.2 }}
                    transition={{ type: "spring", stiffness: 350, damping: 22 }}
                  />

                  {/* Confidence Badge Pill */}
                  <g transform={`translate(${nx}, ${ny - 22})`}>
                    <rect
                      x="-14"
                      y="-7"
                      width="28"
                      height="11"
                      rx="3"
                      fill="var(--surface-card)"
                      stroke={nodeColor}
                      strokeWidth="0.8"
                    />
                    <text
                      x="0"
                      y="1.5"
                      textAnchor="middle"
                      fill="var(--text-primary-token)"
                      className="text-[7.5px] font-mono font-bold select-none"
                    >
                      {node.confidence || 88}%
                    </text>
                  </g>

                  {/* Node Label and Category */}
                  <text
                    x={nx}
                    y={ny + 26}
                    textAnchor="middle"
                    fill="var(--text-primary-token)"
                    className="text-[10px] font-mono font-bold select-none"
                  >
                    {node.label}
                  </text>
                  <text
                    x={nx}
                    y={ny + 37}
                    textAnchor="middle"
                    fill="var(--text-secondary-token)"
                    className="text-[8px] font-mono select-none uppercase tracking-wider"
                  >
                    {categoryLabel}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        {/* Selected Entity Side Detail Panel */}
        <AnimatePresence>
          {selectedNode && (
            <EntityDetailPanel
              node={selectedNode}
              onClose={() => setSelectedNode(null)}
              connectedNodes={selectedConnectedNodes}
              onSelectConnectedNode={(nodeId) => {
                const target = nodes.find((n) => n.id === nodeId);
                if (target) setSelectedNode(target);
              }}
            />
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
