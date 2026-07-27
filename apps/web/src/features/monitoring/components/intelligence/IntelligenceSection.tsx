"use client";

import React from "react";
import { AlertCircle, Search, Compass, CheckCircle2, ShieldAlert } from "lucide-react";
import { IntelligenceBadge } from "./IntelligenceBadge";

interface IntelligenceSectionProps {
  issues: string[];
  findings: string[];
  recommendations: string[];
}

export function IntelligenceSection({
  issues = [],
  findings = [],
  recommendations = [],
}: IntelligenceSectionProps) {
  return (
    <div className="space-y-4">
      {/* Section Header */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <ShieldAlert className="h-4 w-4 text-blue-600 dark:text-blue-400" />
        <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
          RINGKASAN ANALISIS MONITORING
        </h3>
        <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold ml-auto">
          3 ANALYTICAL BLOCKS
        </span>
      </div>

      <div className="grid gap-4">
        {/* 01 ISU UTAMA */}
        <section className="group relative overflow-hidden rounded-xl border border-slate-200 dark:border-[#233047] bg-white dark:bg-[#111827] p-5 transition-all duration-200 hover:border-red-500/40">
          {/* Left indicator stripe */}
          <div className="absolute top-0 left-0 bottom-0 w-1.5 bg-red-500" />

          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400">
                <AlertCircle className="h-6 w-6" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-extrabold text-red-600 dark:text-red-400">
                    01
                  </span>
                  <h4 className="font-mono text-sm font-bold tracking-wider uppercase text-slate-900 dark:text-slate-100">
                    ISU UTAMA
                  </h4>
                </div>
                <p className="font-sans text-xs text-slate-500 dark:text-slate-400">
                  Identifikasi Risiko & Kebocoran Operational Stream
                </p>
              </div>
            </div>
            <IntelligenceBadge tone="critical" size="sm">
              Critical Insight
            </IntelligenceBadge>
          </div>

          <div className="mt-4 border-t border-slate-100 dark:border-slate-800/80 pt-4">
            {issues.length > 0 ? (
              <ul className="space-y-2.5 font-sans text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                {issues.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="font-sans text-xs text-slate-500 dark:text-slate-400 italic">
                Tidak ada isu utama terdeteksi pada snapshot ini.
              </p>
            )}
          </div>
        </section>

        {/* 02 TEMUAN */}
        <section className="group relative overflow-hidden rounded-xl border border-slate-200 dark:border-[#233047] bg-white dark:bg-[#111827] p-5 transition-all duration-200 hover:border-amber-500/40">
          {/* Left indicator stripe */}
          <div className="absolute top-0 left-0 bottom-0 w-1.5 bg-amber-500" />

          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400">
                <Search className="h-6 w-6" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-extrabold text-amber-600 dark:text-amber-400">
                    02
                  </span>
                  <h4 className="font-mono text-sm font-bold tracking-wider uppercase text-slate-900 dark:text-slate-100">
                    TEMUAN
                  </h4>
                </div>
                <p className="font-sans text-xs text-slate-500 dark:text-slate-400">
                  Persepsi Publik & Fakta Data Ekstraksi
                </p>
              </div>
            </div>
            <IntelligenceBadge tone="warning" size="sm">
              Key Finding
            </IntelligenceBadge>
          </div>

          <div className="mt-4 border-t border-slate-100 dark:border-slate-800/80 pt-4">
            {findings.length > 0 ? (
              <ul className="space-y-2.5 font-sans text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                {findings.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="font-sans text-xs text-slate-500 dark:text-slate-400 italic">
                Tidak ada temuan spesifik terdaftar.
              </p>
            )}
          </div>
        </section>

        {/* 03 REKOMENDASI */}
        <section className="group relative overflow-hidden rounded-xl border border-slate-200 dark:border-[#233047] bg-white dark:bg-[#111827] p-5 transition-all duration-200 hover:border-blue-500/40">
          {/* Left indicator stripe */}
          <div className="absolute top-0 left-0 bottom-0 w-1.5 bg-blue-500" />

          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 border border-blue-500/30 text-blue-600 dark:text-blue-400">
                <Compass className="h-6 w-6" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-extrabold text-blue-600 dark:text-blue-400">
                    03
                  </span>
                  <h4 className="font-mono text-sm font-bold tracking-wider uppercase text-slate-900 dark:text-slate-100">
                    REKOMENDASI
                  </h4>
                </div>
                <p className="font-sans text-xs text-slate-500 dark:text-slate-400">
                  Langkah Aksi & Mitigasi Strategis
                </p>
              </div>
            </div>
            <IntelligenceBadge tone="info" size="sm">
              Strategic Action
            </IntelligenceBadge>
          </div>

          <div className="mt-4 border-t border-slate-100 dark:border-slate-800/80 pt-4">
            {recommendations.length > 0 ? (
              <ul className="space-y-2.5 font-sans text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                {recommendations.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-500" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="font-sans text-xs text-slate-500 dark:text-slate-400 italic">
                Belum ada arahan rekomendasi.
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
