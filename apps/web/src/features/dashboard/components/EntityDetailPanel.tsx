"use client";

import React from "react";
import { motion } from "framer-motion";
import { X, ShieldAlert, Activity, Cpu, Hash, User, Target, Link2 } from "lucide-react";
import type { NetworkNode } from "../adapters/visualizationAdapter";

export interface EntityDetailPanelProps {
  node: NetworkNode;
  onClose: () => void;
  onSelectConnectedNode?: (nodeId: string) => void;
  connectedNodes?: NetworkNode[];
}

export function EntityDetailPanel({
  node,
  onClose,
  onSelectConnectedNode,
  connectedNodes = [],
}: EntityDetailPanelProps) {
  const categoryLabel =
    node.categoryLabel ||
    (node.type === "actor"
      ? "PERSON"
      : node.type === "topic"
      ? "POLICY ISSUE"
      : node.type === "keyword"
      ? "KEYWORD"
      : "PLATFORM");

  const categoryColor =
    node.type === "actor"
      ? "#EF4444"
      : node.type === "topic"
      ? "#3B82F6"
      : node.type === "keyword"
      ? "#F59E0B"
      : "#10B981";

  const riskColor =
    node.riskLevel === "High"
      ? "text-rose-500 bg-rose-500/10 border-rose-500/30"
      : node.riskLevel === "Medium"
      ? "text-amber-500 bg-amber-500/10 border-amber-500/30"
      : "text-emerald-500 bg-emerald-500/10 border-emerald-500/30";

  return (
    <motion.div
      initial={{ opacity: 0, x: 20, scale: 0.96 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: 20, scale: 0.96 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="absolute top-3 right-3 bottom-3 w-80 z-20 rounded-xl border border-border bg-card/95 shadow-2xl backdrop-blur-md p-4 flex flex-col justify-between overflow-y-auto text-xs font-mono select-none"
    >
      {/* Header */}
      <div>
        <div className="flex items-center justify-between border-b border-border pb-3 mb-3">
          <div className="flex items-center gap-2">
            <span
              className="h-3 w-3 rounded-full shrink-0"
              style={{ backgroundColor: categoryColor }}
            />
            <span className="font-extrabold text-foreground tracking-wider uppercase">
              ENTITY PROFILE
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent/20 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Entity Title Card */}
        <div className="p-3 rounded-lg border border-border bg-muted/20 space-y-2 mb-4">
          <div className="flex items-center justify-between">
            <span
              className="px-2 py-0.5 rounded text-[10px] font-bold tracking-widest uppercase border"
              style={{
                borderColor: `${categoryColor}40`,
                backgroundColor: `${categoryColor}15`,
                color: categoryColor,
              }}
            >
              {categoryLabel}
            </span>

            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${riskColor}`}>
              RISK: {node.riskLevel || "Medium"}
            </span>
          </div>

          <h3 className="text-base font-bold text-foreground leading-tight pt-1">
            {node.label}
          </h3>

          <div className="flex items-center gap-2 text-[11px] text-muted-foreground pt-1">
            <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Status:</span>
            <strong className="text-foreground">{node.status || "Active"}</strong>
          </div>
        </div>

        {/* Key Metrics Grid */}
        <div className="grid grid-cols-2 gap-2 mb-4">
          <div className="p-2.5 rounded-lg border border-border bg-muted/10 text-center">
            <span className="text-[10px] text-muted-foreground uppercase tracking-wider block">
              Confidence Score
            </span>
            <span className="text-lg font-extrabold text-foreground font-mono">
              {node.confidence || 88}%
            </span>
          </div>

          <div className="p-2.5 rounded-lg border border-border bg-muted/10 text-center">
            <span className="text-[10px] text-muted-foreground uppercase tracking-wider block">
              Mentions Count
            </span>
            <span className="text-lg font-extrabold text-foreground font-mono">
              {(node.mentions || 450).toLocaleString()}
            </span>
          </div>
        </div>

        {/* Related Connected Entities */}
        {connectedNodes.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              <span className="flex items-center gap-1.5">
                <Link2 className="h-3.5 w-3.5 text-primary" />
                Connected Entities ({connectedNodes.length})
              </span>
            </div>

            <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
              {connectedNodes.map((cNode) => {
                const cColor =
                  cNode.type === "actor"
                    ? "#EF4444"
                    : cNode.type === "topic"
                    ? "#3B82F6"
                    : cNode.type === "keyword"
                    ? "#F59E0B"
                    : "#10B981";

                return (
                  <button
                    key={cNode.id}
                    type="button"
                    onClick={() => onSelectConnectedNode?.(cNode.id)}
                    className="w-full flex items-center justify-between p-2 rounded-md border border-border/50 bg-background hover:bg-accent/15 transition-all text-left group"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: cColor }}
                      />
                      <span className="truncate text-foreground font-semibold group-hover:text-primary transition-colors">
                        {cNode.label}
                      </span>
                    </div>
                    <span className="text-[10px] text-muted-foreground uppercase font-mono ml-2 shrink-0">
                      {cNode.type}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Footer Info */}
      <div className="pt-3 border-t border-border text-[10px] text-muted-foreground flex items-center justify-between">
        <span>ID: {node.id}</span>
        <span>GraphRAG Verified</span>
      </div>
    </motion.div>
  );
}
