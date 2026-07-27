"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { AlertCircle, Search, Compass, ChevronDown, ChevronUp, ShieldAlert, CheckCircle2 } from "lucide-react";
import { IntelligenceBadge } from "../intelligence/IntelligenceBadge";

interface AIAnalysisTabProps {
  issues: string[];
  findings: string[];
  recommendations: string[];
}

export function AIAnalysisTab({
  issues = [],
  findings = [],
  recommendations = [],
}: AIAnalysisTabProps) {
  const [expandedIssues, setExpandedIssues] = useState(true);
  const [expandedFindings, setExpandedFindings] = useState(true);
  const [expandedRecommendations, setExpandedRecommendations] = useState(true);

  return (
    <div className="space-y-4">
      {/* Tab Section Header */}
      <div className="flex items-center justify-between border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-purple-500" />
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
            ENTERPRISE AI ANALYSIS & DEEP INSIGHTS
          </h3>
        </div>
        <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-purple-500/10 text-purple-500 border border-purple-500/20">
          3 VERTICAL INSIGHT BLOCKS
        </span>
      </div>

      <div className="grid gap-4">
        {/* 01 ISU UTAMA */}
        <section className="relative overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs transition-colors duration-200">
          {/* Left indicator line */}
          <div className="absolute top-0 left-0 bottom-0 w-1.5 bg-destructive" />

          <div
            className="flex cursor-pointer items-center justify-between p-5 select-none"
            onClick={() => setExpandedIssues(!expandedIssues)}
          >
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-destructive/10 border border-destructive/30 text-destructive">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-extrabold text-destructive">
                    01
                  </span>
                  <h4 className="font-mono text-sm font-bold tracking-wider uppercase text-foreground">
                    ISU UTAMA
                  </h4>
                </div>
                <p className="font-sans text-xs text-muted-foreground">
                  Identifikasi Risiko & Kebocoran Operational Stream ({issues.length} poin)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <IntelligenceBadge tone="critical" size="sm">
                Critical Insight
              </IntelligenceBadge>
              <button
                type="button"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground"
              >
                {expandedIssues ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <AnimatePresence initial={false}>
            {expandedIssues && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.25, ease: "easeInOut" }}
                className="overflow-hidden"
              >
                <div className="border-t border-border p-5 pt-4">
                  {issues.length > 0 ? (
                    <ul className="space-y-3 font-sans text-xs leading-relaxed text-foreground">
                      {issues.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-3 rounded-lg bg-destructive/5 p-3 border border-destructive/10">
                          <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-destructive" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="font-sans text-xs text-muted-foreground italic">
                      Tidak ada isu utama terdeteksi pada snapshot ini.
                    </p>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* 02 TEMUAN */}
        <section className="relative overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs transition-colors duration-200">
          {/* Left indicator line */}
          <div className="absolute top-0 left-0 bottom-0 w-1.5 bg-amber-500" />

          <div
            className="flex cursor-pointer items-center justify-between p-5 select-none"
            onClick={() => setExpandedFindings(!expandedFindings)}
          >
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-500">
                <Search className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-extrabold text-amber-500">
                    02
                  </span>
                  <h4 className="font-mono text-sm font-bold tracking-wider uppercase text-foreground">
                    TEMUAN
                  </h4>
                </div>
                <p className="font-sans text-xs text-muted-foreground">
                  Persepsi Publik & Fakta Data Ekstraksi ({findings.length} poin)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <IntelligenceBadge tone="warning" size="sm">
                Key Finding
              </IntelligenceBadge>
              <button
                type="button"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground"
              >
                {expandedFindings ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <AnimatePresence initial={false}>
            {expandedFindings && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.25, ease: "easeInOut" }}
                className="overflow-hidden"
              >
                <div className="border-t border-border p-5 pt-4">
                  {findings.length > 0 ? (
                    <ul className="space-y-3 font-sans text-xs leading-relaxed text-foreground">
                      {findings.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-3 rounded-lg bg-amber-500/5 p-3 border border-amber-500/10">
                          <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="font-sans text-xs text-muted-foreground italic">
                      Tidak ada temuan spesifik terdaftar.
                    </p>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* 03 REKOMENDASI */}
        <section className="relative overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs transition-colors duration-200">
          {/* Left indicator line */}
          <div className="absolute top-0 left-0 bottom-0 w-1.5 bg-primary" />

          <div
            className="flex cursor-pointer items-center justify-between p-5 select-none"
            onClick={() => setExpandedRecommendations(!expandedRecommendations)}
          >
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 border border-primary/30 text-primary">
                <Compass className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-extrabold text-primary">
                    03
                  </span>
                  <h4 className="font-mono text-sm font-bold tracking-wider uppercase text-foreground">
                    REKOMENDASI
                  </h4>
                </div>
                <p className="font-sans text-xs text-muted-foreground">
                  Langkah Aksi & Mitigasi Strategis ({recommendations.length} poin)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <IntelligenceBadge tone="info" size="sm">
                Strategic Action
              </IntelligenceBadge>
              <button
                type="button"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground"
              >
                {expandedRecommendations ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <AnimatePresence initial={false}>
            {expandedRecommendations && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.25, ease: "easeInOut" }}
                className="overflow-hidden"
              >
                <div className="border-t border-border p-5 pt-4">
                  {recommendations.length > 0 ? (
                    <ul className="space-y-3 font-sans text-xs leading-relaxed text-foreground">
                      {recommendations.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-3 rounded-lg bg-primary/5 p-3 border border-primary/10">
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="font-sans text-xs text-muted-foreground italic">
                      Belum ada arahan rekomendasi.
                    </p>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </div>
    </div>
  );
}
