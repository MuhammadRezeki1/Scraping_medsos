"use client";

import React from "react";
import { Clock3, Sparkles, X, Check } from "lucide-react";
import { IntelligenceBadge } from "../../monitoring/components/intelligence/IntelligenceBadge";

export type FrequencyMode =
  | "preset-business"
  | "preset-morning"
  | "preset-evening"
  | "every-1h"
  | "every-2h"
  | "every-4h"
  | "every-6h"
  | "every-12h"
  | "custom";

interface SchedulePresetsProps {
  selectedHours: number[];
  onHoursChange: (hours: number[]) => void;
  frequencyMode: FrequencyMode;
  onFrequencyModeChange: (mode: FrequencyMode) => void;
  triggerType: "CRON" | "INTERVAL" | "MANUAL";
  onTriggerTypeChange: (type: "CRON" | "INTERVAL" | "MANUAL") => void;
  intervalMinutes: number;
  onIntervalMinutesChange: (min: number) => void;
}

export function SchedulePresets({
  selectedHours,
  onHoursChange,
  frequencyMode,
  onFrequencyModeChange,
  triggerType,
  onTriggerTypeChange,
  intervalMinutes,
  onIntervalMinutesChange,
}: SchedulePresetsProps) {

  const applyPreset = (mode: FrequencyMode) => {
    onFrequencyModeChange(mode);
    onTriggerTypeChange("CRON");

    switch (mode) {
      case "preset-business":
        onHoursChange([8, 13, 20]);
        break;
      case "preset-morning":
        onHoursChange([7]);
        break;
      case "preset-evening":
        onHoursChange([19, 22]);
        break;
      case "every-1h":
        onHoursChange(Array.from({ length: 24 }, (_, i) => i));
        break;
      case "every-2h":
        onHoursChange([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]);
        break;
      case "every-4h":
        onHoursChange([0, 4, 8, 12, 16, 20]);
        break;
      case "every-6h":
        onHoursChange([0, 6, 12, 18]);
        break;
      case "every-12h":
        onHoursChange([8, 20]);
        break;
      case "custom":
        break;
    }
  };

  const toggleHourChip = (hour: number) => {
    onFrequencyModeChange("custom");
    if (selectedHours.includes(hour)) {
      onHoursChange(selectedHours.filter((h) => h !== hour));
    } else {
      onHoursChange([...selectedHours, hour].sort((a, b) => a - b));
    }
  };

  const removeHour = (hour: number) => {
    onFrequencyModeChange("custom");
    onHoursChange(selectedHours.filter((h) => h !== hour));
  };

  return (
    <div className="space-y-5 rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs transition-colors duration-200">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Clock3 className="h-5 w-5 text-primary" />
          <div>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
              SEKSI 04 — JADWAL EKSEKUSI & FREKUENSI
            </h3>
            <p className="font-sans text-xs text-muted-foreground">
              Pengaturan interval waktu otomatis dan cron schedule OSINT monitoring
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <IntelligenceBadge tone="info" size="sm">
            Zona Waktu: Asia/Jakarta (WIB)
          </IntelligenceBadge>
        </div>
      </div>

      {/* Mode Selector: CRON vs INTERVAL vs MANUAL */}
      <div className="grid gap-3 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => onTriggerTypeChange("CRON")}
          className={`flex items-center justify-between rounded-lg border p-3 font-mono text-xs font-semibold uppercase transition-all ${
            triggerType === "CRON"
              ? "border-primary bg-primary/10 text-primary shadow-xs"
              : "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
          }`}
        >
          <span>Jam Eksekusi Harian</span>
          {triggerType === "CRON" && <Check className="h-4 w-4 text-primary" />}
        </button>

        <button
          type="button"
          onClick={() => onTriggerTypeChange("INTERVAL")}
          className={`flex items-center justify-between rounded-lg border p-3 font-mono text-xs font-semibold uppercase transition-all ${
            triggerType === "INTERVAL"
              ? "border-primary bg-primary/10 text-primary shadow-xs"
              : "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
          }`}
        >
          <span>Interval Menit</span>
          {triggerType === "INTERVAL" && <Check className="h-4 w-4 text-primary" />}
        </button>

        <button
          type="button"
          onClick={() => onTriggerTypeChange("MANUAL")}
          className={`flex items-center justify-between rounded-lg border p-3 font-mono text-xs font-semibold uppercase transition-all ${
            triggerType === "MANUAL"
              ? "border-primary bg-primary/10 text-primary shadow-xs"
              : "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
          }`}
        >
          <span>Eksekusi Manual</span>
          {triggerType === "MANUAL" && <Check className="h-4 w-4 text-primary" />}
        </button>
      </div>

      {/* CRON MODE: SMART PRESETS & HOURLY CHIPS */}
      {triggerType === "CRON" && (
        <div className="space-y-5 border-t border-border pt-4">
          {/* SMART QUICK PRESETS ROW */}
          <div className="space-y-2">
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              Preset Rekomendasi
            </span>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => applyPreset("preset-business")}
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-bold uppercase transition-all ${
                  frequencyMode === "preset-business"
                    ? "border-primary bg-primary text-primary-foreground shadow-xs"
                    : "border-border bg-muted/50 text-foreground hover:bg-muted"
                }`}
              >
                <span>Monitoring Kantor (08.00, 13.00, 20.00 WIB)</span>
                <span className="rounded bg-amber-500/20 px-1 py-0.2 text-[9px] text-amber-600 dark:text-amber-300">
                  REKOMENDASI UTAMA
                </span>
              </button>

              <button
                type="button"
                onClick={() => applyPreset("preset-morning")}
                className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold uppercase transition-all ${
                  frequencyMode === "preset-morning"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-muted/50 text-foreground hover:bg-muted"
                }`}
              >
                Monitoring Pagi (07.00 WIB)
              </button>

              <button
                type="button"
                onClick={() => applyPreset("preset-evening")}
                className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold uppercase transition-all ${
                  frequencyMode === "preset-evening"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-muted/50 text-foreground hover:bg-muted"
                }`}
              >
                Monitoring Malam (19.00, 22.00 WIB)
              </button>

              <button
                type="button"
                onClick={() => applyPreset("every-2h")}
                className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold uppercase transition-all ${
                  frequencyMode === "every-2h"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-muted/50 text-foreground hover:bg-muted"
                }`}
              >
                Monitoring Intensif (Setiap 2 Jam)
              </button>

              <button
                type="button"
                onClick={() => applyPreset("every-1h")}
                className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold uppercase transition-all ${
                  frequencyMode === "every-1h"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-muted/50 text-foreground hover:bg-muted"
                }`}
              >
                Monitoring 24 Jam (Setiap Jam)
              </button>
            </div>
          </div>

          {/* FREQUENCY PRESETS ROW */}
          <div className="space-y-2">
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Frekuensi Interval Eksekusi
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
              {(
                [
                  { id: "every-1h", label: "Setiap Jam" },
                  { id: "every-2h", label: "Setiap 2 Jam" },
                  { id: "every-4h", label: "Setiap 4 Jam" },
                  { id: "every-6h", label: "Setiap 6 Jam" },
                  { id: "every-12h", label: "Setiap 12 Jam" },
                  { id: "custom", label: "Jadwal Kustom" },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id as FrequencyMode)}
                  className={`h-9 rounded-lg border font-mono text-xs font-semibold uppercase transition-all ${
                    frequencyMode === preset.id
                      ? "border-primary bg-primary/10 text-primary font-bold shadow-xs"
                      : "border-border bg-card text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* SELECTED HOURS REMOVABLE BADGES ROW */}
          {selectedHours.length > 0 && (
            <div className="space-y-2 rounded-lg bg-muted/40 p-3 border border-border">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted-foreground block">
                Jam Eksekusi Terpilih ({selectedHours.length} slot):
              </span>
              <div className="flex flex-wrap gap-2">
                {selectedHours.map((h) => (
                  <span
                    key={h}
                    className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1 font-mono text-xs font-bold text-primary"
                  >
                    <span>Jam {String(h).padStart(2, "0")}.00 WIB</span>
                    <button
                      type="button"
                      onClick={() => removeHour(h)}
                      className="ml-1 rounded hover:bg-primary/20 p-0.5"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* ENTERPRISE HOURLY CHIPS SELECTOR (00..23) */}
          <div className="space-y-2">
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Pilihan Jam (Siklus 24 Jam)
            </span>
            <div className="grid grid-cols-6 gap-2 sm:grid-cols-8 lg:grid-cols-12">
              {Array.from({ length: 24 }, (_, h) => {
                const isSelected = selectedHours.includes(h);
                return (
                  <button
                    key={h}
                    type="button"
                    onClick={() => toggleHourChip(h)}
                    className={`flex h-9 items-center justify-center rounded-lg border font-mono text-xs font-bold transition-all ${
                      isSelected
                        ? "border-primary bg-primary text-primary-foreground shadow-xs scale-[1.02]"
                        : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:bg-muted/60"
                    }`}
                  >
                    {String(h).padStart(2, "0")}.00
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* INTERVAL MODE */}
      {triggerType === "INTERVAL" && (
        <div className="space-y-2 border-t border-border pt-4">
          <label htmlFor="interval-minutes-input" className="font-mono text-xs font-bold uppercase tracking-wider text-foreground block">
            Interval Eksekusi (Menit)
          </label>
          <div className="flex items-center gap-3">
            <input
              id="interval-minutes-input"
              type="number"
              min={1}
              value={intervalMinutes}
              onChange={(e) => onIntervalMinutesChange(Math.max(1, Number(e.target.value) || 1))}
              className="h-10 w-40 rounded-lg border border-input bg-background px-3 font-mono text-sm text-foreground focus:border-primary focus:outline-none"
            />
            <span className="font-mono text-xs text-muted-foreground">
              Jalan otomatis setiap {intervalMinutes} menit
            </span>
          </div>
        </div>
      )}

      {/* MANUAL MODE */}
      {triggerType === "MANUAL" && (
        <div className="border-t border-border pt-4">
          <p className="font-sans text-xs text-muted-foreground italic">
            Laporan harian hanya akan berjalan saat tombol "Jalankan Sekarang" ditekan secara manual.
          </p>
        </div>
      )}
    </div>
  );
}
