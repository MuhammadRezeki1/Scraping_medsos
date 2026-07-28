"use client";

import React from "react";
import { Clock3, Sparkles, X, Check, Plus, Pencil, Save } from "lucide-react";
import { IntelligenceBadge } from "../../monitoring/components/intelligence/IntelligenceBadge";
import type { DailyScheduleSlot } from "../types/scheduler.types";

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
  selectedSlots: DailyScheduleSlot[];
  onSlotsChange: (slots: DailyScheduleSlot[]) => void;
  frequencyMode: FrequencyMode;
  onFrequencyModeChange: (mode: FrequencyMode) => void;
  triggerType: "CRON" | "INTERVAL" | "MANUAL";
  onTriggerTypeChange: (type: "CRON" | "INTERVAL" | "MANUAL") => void;
  intervalMinutes: number;
  onIntervalMinutesChange: (min: number) => void;
}

export function SchedulePresets({
  selectedSlots,
  onSlotsChange,
  frequencyMode,
  onFrequencyModeChange,
  triggerType,
  onTriggerTypeChange,
  intervalMinutes,
  onIntervalMinutesChange,
}: SchedulePresetsProps) {
  const [customHour, setCustomHour] = React.useState("12");
  const [customMinute, setCustomMinute] = React.useState("30");
  const [editingSlot, setEditingSlot] = React.useState<DailyScheduleSlot | null>(null);
  const [timeError, setTimeError] = React.useState<string | null>(null);
  const hourInputRef = React.useRef<HTMLInputElement>(null);

  const updateSlots = (slots: DailyScheduleSlot[]) => {
    onSlotsChange(
      [...slots]
        .filter((slot) => Number.isInteger(slot.hour) && slot.hour >= 0 && slot.hour <= 23)
        .filter((slot) => Number.isInteger(slot.minute) && slot.minute >= 0 && slot.minute <= 59)
        .filter(
          (slot, index, values) =>
            values.findIndex(
              (candidate) => candidate.hour === slot.hour && candidate.minute === slot.minute,
            ) === index,
        )
        .sort((left, right) => left.hour - right.hour || left.minute - right.minute)
        .slice(0, 24),
    );
  };

  const applyPreset = (mode: FrequencyMode) => {
    onFrequencyModeChange(mode);
    onTriggerTypeChange("CRON");

    switch (mode) {
      case "preset-business":
        updateSlots([
          { hour: 8, minute: 0 },
          { hour: 13, minute: 0 },
          { hour: 20, minute: 0 },
        ]);
        break;
      case "preset-morning":
        updateSlots([{ hour: 7, minute: 0 }]);
        break;
      case "preset-evening":
        updateSlots([
          { hour: 19, minute: 0 },
          { hour: 22, minute: 0 },
        ]);
        break;
      case "every-1h":
        updateSlots(Array.from({ length: 24 }, (_, hour) => ({ hour, minute: 0 })));
        break;
      case "every-2h":
        updateSlots(
          [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22].map((hour) => ({ hour, minute: 0 })),
        );
        break;
      case "every-4h":
        updateSlots([0, 4, 8, 12, 16, 20].map((hour) => ({ hour, minute: 0 })));
        break;
      case "every-6h":
        updateSlots([0, 6, 12, 18].map((hour) => ({ hour, minute: 0 })));
        break;
      case "every-12h":
        updateSlots([
          { hour: 8, minute: 0 },
          { hour: 20, minute: 0 },
        ]);
        break;
      case "custom":
        break;
    }
  };

  const toggleHourChip = (hour: number) => {
    onFrequencyModeChange("custom");
    if (selectedSlots.some((slot) => slot.hour === hour)) {
      updateSlots(selectedSlots.filter((slot) => slot.hour !== hour));
    } else {
      updateSlots([...selectedSlots, { hour, minute: 0 }]);
    }
  };

  const removeSlot = (slot: DailyScheduleSlot) => {
    onFrequencyModeChange("custom");
    if (editingSlot?.hour === slot.hour && editingSlot.minute === slot.minute) {
      setEditingSlot(null);
      setTimeError(null);
    }
    updateSlots(
      selectedSlots.filter(
        (current) => current.hour !== slot.hour || current.minute !== slot.minute,
      ),
    );
  };

  const openTimeEditor = (slot?: DailyScheduleSlot) => {
    onFrequencyModeChange("custom");
    setEditingSlot(slot ?? null);
    setTimeError(null);

    if (slot) {
      setCustomHour(String(slot.hour).padStart(2, "0"));
      setCustomMinute(String(slot.minute).padStart(2, "0"));
    }

    window.requestAnimationFrame(() => hourInputRef.current?.focus());
  };

  const saveCustomSlot = () => {
    const hour = Number(customHour);
    const minute = Number(customMinute);

    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      setTimeError("Jam harus berupa angka 00 sampai 23.");
      hourInputRef.current?.focus();
      return;
    }
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
      setTimeError("Menit harus berupa angka 00 sampai 59.");
      return;
    }

    onFrequencyModeChange("custom");
    const remainingSlots = editingSlot
      ? selectedSlots.filter(
          (slot) => slot.hour !== editingSlot.hour || slot.minute !== editingSlot.minute,
        )
      : selectedSlots;
    if (remainingSlots.some((slot) => slot.hour === hour && slot.minute === minute)) {
      setTimeError("Waktu tersebut sudah ada di daftar jadwal.");
      return;
    }
    if (!editingSlot && selectedSlots.length >= 24) {
      setTimeError("Maksimal 24 waktu eksekusi dalam satu hari.");
      return;
    }

    updateSlots([...remainingSlots, { hour, minute }]);
    setCustomHour(String(hour).padStart(2, "0"));
    setCustomMinute(String(minute).padStart(2, "0"));
    setEditingSlot(null);
    setTimeError(null);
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

          {frequencyMode === "custom" ? (
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
              <div className="flex flex-wrap items-end gap-3">
                <label className="space-y-1">
                  <span className="block font-mono text-[11px] font-bold uppercase text-muted-foreground">
                    Jam (00-23)
                  </span>
                  <input
                    ref={hourInputRef}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={23}
                    step={1}
                    value={customHour}
                    onChange={(event) => {
                      setCustomHour(event.target.value);
                      setTimeError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") saveCustomSlot();
                    }}
                    className="h-10 w-24 rounded-md border border-input bg-background px-3 font-mono text-sm font-bold text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                </label>
                <span className="pb-2 font-mono text-lg font-bold text-muted-foreground">:</span>
                <label className="space-y-1">
                  <span className="block font-mono text-[11px] font-bold uppercase text-muted-foreground">
                    Menit (00-59)
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={59}
                    step={1}
                    value={customMinute}
                    onChange={(event) => {
                      setCustomMinute(event.target.value);
                      setTimeError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") saveCustomSlot();
                    }}
                    className="h-10 w-24 rounded-md border border-input bg-background px-3 font-mono text-sm font-bold text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                </label>
                <button
                  type="button"
                  onClick={saveCustomSlot}
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 font-mono text-xs font-bold uppercase text-primary-foreground hover:bg-primary/90"
                >
                  {editingSlot ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  {editingSlot ? "Simpan Perubahan" : "Tambah Waktu"}
                </button>
                {editingSlot ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingSlot(null);
                      setTimeError(null);
                    }}
                    className="h-10 rounded-md border border-border px-3 font-mono text-xs font-semibold uppercase text-muted-foreground hover:bg-muted"
                  >
                    Batal Edit
                  </button>
                ) : null}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] font-bold uppercase text-muted-foreground">
                  Pilih menit cepat:
                </span>
                {[0, 10, 15, 20, 30, 40, 45, 50].map((minute) => (
                  <button
                    key={minute}
                    type="button"
                    onClick={() => {
                      setCustomMinute(String(minute).padStart(2, "0"));
                      setTimeError(null);
                    }}
                    className={`h-7 min-w-10 rounded border px-2 font-mono text-xs font-bold ${
                      Number(customMinute) === minute
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:border-primary/40"
                    }`}
                  >
                    .{String(minute).padStart(2, "0")}
                  </button>
                ))}
              </div>

              {timeError ? (
                <p className="mt-2 font-sans text-xs font-medium text-destructive">{timeError}</p>
              ) : null}
            </div>
          ) : null}

          {/* SELECTED HOURS REMOVABLE BADGES ROW */}
          {selectedSlots.length > 0 && (
            <div className="space-y-2 rounded-lg bg-muted/40 p-3 border border-border">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted-foreground block">
                Waktu Eksekusi Terpilih ({selectedSlots.length} slot):
              </span>
              <div className="flex flex-wrap gap-2">
                {selectedSlots.map((slot) => (
                  <div
                    key={`${slot.hour}-${slot.minute}`}
                    className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1 font-mono text-xs font-bold text-primary"
                  >
                    <button
                      type="button"
                      title="Klik untuk mengubah jam dan menit"
                      onClick={() => openTimeEditor(slot)}
                      className="inline-flex h-6 items-center gap-1.5 rounded px-1 hover:bg-primary/15"
                    >
                      <span>
                        {String(slot.hour).padStart(2, "0")}:{String(slot.minute).padStart(2, "0")}{" "}
                        WIB
                      </span>
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="Hapus waktu"
                      onClick={() => removeSlot(slot)}
                      className="ml-1 rounded hover:bg-primary/20 p-0.5"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {selectedSlots.length < 24 ? (
                  <button
                    type="button"
                    title="Tambah waktu custom"
                    onClick={() => openTimeEditor()}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-dashed border-primary/40 text-primary hover:bg-primary/10"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                ) : null}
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
                const isSelected = selectedSlots.some((slot) => slot.hour === h);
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
          <label
            htmlFor="interval-minutes-input"
            className="font-mono text-xs font-bold uppercase tracking-wider text-foreground block"
          >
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
            Laporan harian hanya akan berjalan saat tombol &ldquo;Jalankan Sekarang&rdquo; ditekan
            secara manual.
          </p>
        </div>
      )}
    </div>
  );
}
