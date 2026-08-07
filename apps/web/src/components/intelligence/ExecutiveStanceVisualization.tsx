"use client";

import { BrainCircuit, Info, ThumbsDown, ThumbsUp } from "lucide-react";

export function ExecutiveStanceVisualization({
  proCount,
  contraCount,
  neutralCount,
  insight,
}: {
  proCount: number;
  contraCount: number;
  neutralCount: number;
  insight?: string;
}) {
  const compared = proCount + contraCount;
  const total = compared + neutralCount;
  const proPercent = compared > 0 ? Math.round((proCount / compared) * 100) : 0;
  const contraPercent = compared > 0 ? 100 - proPercent : 0;
  const ratio =
    proCount > 0
      ? `1 : ${(contraCount / proCount).toFixed(1)}`
      : contraCount > 0
        ? `0 : ${contraCount}`
        : "0 : 0";
  const dominant = contraCount > proCount ? "Kontra" : proCount > contraCount ? "Pro" : "Seimbang";
  const fallbackInsight =
    dominant === "Seimbang"
      ? "Opini pro dan kontra berada pada tingkat yang seimbang. Belum terlihat satu posisi yang mendominasi percakapan terklasifikasi."
      : `${dominant} mendominasi komentar yang menunjukkan sikap tegas. Pola ini menandakan framing ${dominant.toLocaleLowerCase("id-ID")} lebih kuat pada percakapan terklasifikasi.`;

  return (
    <section className="rounded-[18px] bg-gradient-to-br from-emerald-400/30 via-white/10 to-red-500/30 p-px shadow-[0_22px_70px_rgba(0,0,0,0.38)]">
      <div className="overflow-hidden rounded-[17px] bg-[#0B1020]/95 p-4 backdrop-blur-xl sm:p-6">
        <div className="grid items-center gap-5 xl:grid-cols-[minmax(180px,1fr)_minmax(300px,1.35fr)_minmax(180px,1fr)]">
          <StanceCard tone="pro" label="PRO" percentage={proPercent} count={proCount} />

          <div className="flex min-w-0 flex-col items-center">
            <div className="relative grid h-56 w-56 place-items-center sm:h-64 sm:w-64">
              <div className="absolute inset-5 rounded-full bg-gradient-to-br from-emerald-400/15 to-red-500/15 blur-2xl" />
              <svg
                viewBox="0 0 120 120"
                className="relative h-full w-full -rotate-90"
                aria-hidden="true"
              >
                <circle cx="60" cy="60" r="48" fill="none" stroke="#121826" strokeWidth="12" />
                <circle
                  cx="60"
                  cy="60"
                  r="48"
                  pathLength="100"
                  fill="none"
                  stroke="url(#omega-pro-gradient)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${proPercent} ${100 - proPercent}`}
                  className="omega-donut-reveal"
                />
                <circle
                  cx="60"
                  cy="60"
                  r="48"
                  pathLength="100"
                  fill="none"
                  stroke="url(#omega-contra-gradient)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${contraPercent} ${100 - contraPercent}`}
                  strokeDashoffset={-proPercent}
                  className="omega-donut-reveal"
                />
                <defs>
                  <linearGradient id="omega-pro-gradient" x1="0" y1="0" x2="1" y2="1">
                    <stop stopColor="#00D084" />
                    <stop offset="1" stopColor="#16C784" />
                  </linearGradient>
                  <linearGradient id="omega-contra-gradient" x1="0" y1="0" x2="1" y2="1">
                    <stop stopColor="#FF4D4F" />
                    <stop offset="1" stopColor="#E53935" />
                  </linearGradient>
                </defs>
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-xs uppercase tracking-[0.2em] text-slate-400">Rasio</span>
                <strong className="mt-1 text-4xl font-semibold tracking-tight text-white">
                  {ratio}
                </strong>
                <span className="mt-2 text-xs text-slate-400">
                  {total.toLocaleString("id-ID")} komentar dianalisis
                </span>
              </div>
            </div>

            <div
              className="mt-1 flex h-3 w-full max-w-lg overflow-hidden rounded-full bg-[#121826] p-0.5 shadow-[0_0_22px_rgba(255,77,79,0.14)]"
              aria-label={`Pro ${proPercent} persen, kontra ${contraPercent} persen`}
            >
              <div
                className="relative overflow-hidden rounded-l-full bg-gradient-to-r from-[#00D084] to-[#16C784] shadow-[0_0_18px_rgba(0,208,132,0.45)] transition-[width] duration-700"
                style={{ width: `${proPercent}%` }}
              >
                <span className="absolute inset-0 bg-[repeating-linear-gradient(120deg,transparent_0,transparent_8px,rgba(255,255,255,0.14)_8px,rgba(255,255,255,0.14)_11px)]" />
              </div>
              <div
                className="relative overflow-hidden rounded-r-full bg-gradient-to-r from-[#FF4D4F] to-[#E53935] shadow-[0_0_18px_rgba(255,77,79,0.42)] transition-[width] duration-700"
                style={{ width: `${contraPercent}%` }}
              >
                <span className="absolute inset-0 bg-[repeating-linear-gradient(120deg,transparent_0,transparent_8px,rgba(255,255,255,0.12)_8px,rgba(255,255,255,0.12)_11px)]" />
              </div>
            </div>
          </div>

          <StanceCard tone="contra" label="KONTRA" percentage={contraPercent} count={contraCount} />
        </div>

        <div className="mt-6 rounded-2xl border border-white/10 bg-[#121826]/90 p-4 shadow-inner sm:p-5">
          <div className="flex items-center gap-2 text-xs font-semibold tracking-[0.18em] text-amber-300">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-amber-300/10">
              <BrainCircuit className="h-4 w-4" />
            </span>
            INSIGHT
          </div>
          <p className="mt-3 line-clamp-3 text-sm leading-6 text-slate-300">
            {cleanInsight(insight) || fallbackInsight}
          </p>
        </div>

        <div className="mt-3 flex justify-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#FFC857]/25 bg-[#FFC857]/10 px-3 py-1.5 text-xs text-[#FFD87B]">
            <Info className="h-3.5 w-3.5" />
            {neutralCount.toLocaleString("id-ID")} komentar belum menunjukkan sikap yang tegas.
          </div>
        </div>
      </div>
    </section>
  );
}

function StanceCard({
  tone,
  label,
  percentage,
  count,
}: {
  tone: "pro" | "contra";
  label: string;
  percentage: number;
  count: number;
}) {
  const positive = tone === "pro";
  const Icon = positive ? ThumbsUp : ThumbsDown;
  return (
    <div
      className={`flex items-center gap-4 rounded-2xl border p-4 backdrop-blur-md xl:flex-col xl:py-6 xl:text-center ${
        positive
          ? "border-[#00D084]/20 bg-[#00D084]/[0.055] shadow-[inset_0_1px_rgba(0,208,132,0.08)]"
          : "border-[#FF4D4F]/20 bg-[#FF4D4F]/[0.055] shadow-[inset_0_1px_rgba(255,77,79,0.08)]"
      }`}
    >
      <div
        className={`grid h-14 w-14 shrink-0 place-items-center rounded-full border ${
          positive
            ? "border-[#00D084]/35 bg-[#00D084]/10 text-[#00D084] shadow-[0_0_26px_rgba(0,208,132,0.16)]"
            : "border-[#FF4D4F]/35 bg-[#FF4D4F]/10 text-[#FF4D4F] shadow-[0_0_26px_rgba(255,77,79,0.16)]"
        }`}
      >
        <Icon className="h-7 w-7" />
      </div>
      <div>
        <p className={`text-sm font-semibold ${positive ? "text-[#00D084]" : "text-[#FF4D4F]"}`}>
          {label}
        </p>
        <p className="mt-1 text-[44px] font-semibold leading-none tracking-tight text-white">
          {percentage}%
        </p>
        <span
          className={`mt-3 inline-flex rounded-full border px-2.5 py-1 text-xs ${
            positive
              ? "border-[#00D084]/25 bg-[#00D084]/10 text-[#5EE8B3]"
              : "border-[#FF4D4F]/25 bg-[#FF4D4F]/10 text-[#FF8A8B]"
          }`}
        >
          {count.toLocaleString("id-ID")} Komentar
        </span>
      </div>
    </div>
  );
}

function cleanInsight(value?: string) {
  return (value ?? "").replace(/\s+/g, " ").trim();
}
