import { SchedulerTriggerType } from "@prisma/client";

export const MIN_SCHEDULER_SPACING_MINUTES = 30;
const MINUTES_PER_DAY = 24 * 60;

export interface SchedulerTimingCandidate {
  id?: string;
  name: string;
  triggerType: SchedulerTriggerType | string;
  cronExpression: string | null;
  configuration: unknown;
}

export interface SchedulerTimingConflict {
  candidateMinutes: number;
  existingMinutes: number;
  existing: SchedulerTimingCandidate;
}

function minuteValue(hour: number, minute: number) {
  return hour * 60 + minute;
}

function cronFieldValues(field: string, maximum: number): number[] | null {
  if (!field || field === "*" || field.includes("/") || field.includes("-")) return null;
  const values = field.split(",").map((part) => Number(part));
  if (
    values.length === 0 ||
    values.some((value) => !Number.isInteger(value) || value < 0 || value > maximum)
  ) {
    return null;
  }
  return [...new Set(values)];
}

/** Returns local daily run slots. Wildcard/range/step cron expressions are intentionally
 * ignored because they do not describe a finite set of comparable daily times. */
export function schedulerRunMinutes(
  candidate: Pick<SchedulerTimingCandidate, "triggerType" | "cronExpression" | "configuration">,
): number[] {
  if (String(candidate.triggerType).toUpperCase() !== SchedulerTriggerType.CRON) return [];
  const configuration = candidate.configuration;
  if (configuration && typeof configuration === "object" && !Array.isArray(configuration)) {
    const scheduleTimes = (configuration as { scheduleTimes?: unknown }).scheduleTimes;
    if (Array.isArray(scheduleTimes)) {
      const slots = scheduleTimes
        .map((slot) => {
          if (!slot || typeof slot !== "object" || Array.isArray(slot)) return null;
          const hour = Number((slot as { hour?: unknown }).hour);
          const minute = Number((slot as { minute?: unknown }).minute);
          return Number.isInteger(hour) &&
            hour >= 0 &&
            hour <= 23 &&
            Number.isInteger(minute) &&
            minute >= 0 &&
            minute <= 59
            ? minuteValue(hour, minute)
            : null;
        })
        .filter((value): value is number => value !== null);
      if (slots.length > 0) return [...new Set(slots)].sort((a, b) => a - b);
    }
  }
  const fields = String(candidate.cronExpression ?? "")
    .trim()
    .split(/\s+/);
  if (fields.length < 2) return [];
  const minutes = cronFieldValues(fields[0]!, 59);
  const hours = cronFieldValues(fields[1]!, 23);
  if (!minutes || !hours) return [];
  return [
    ...new Set(hours.flatMap((hour) => minutes.map((minute) => minuteValue(hour, minute)))),
  ].sort((a, b) => a - b);
}

export function spacingMinutes(left: number, right: number) {
  const difference = Math.abs(left - right);
  return Math.min(difference, MINUTES_PER_DAY - difference);
}

export function findSchedulerTimingConflict(
  candidate: Pick<SchedulerTimingCandidate, "triggerType" | "cronExpression" | "configuration">,
  existing: readonly SchedulerTimingCandidate[],
): SchedulerTimingConflict | null {
  const candidateMinutes = schedulerRunMinutes(candidate);
  for (let index = 0; index < candidateMinutes.length; index += 1) {
    for (let next = index + 1; next < candidateMinutes.length; next += 1) {
      if (
        spacingMinutes(candidateMinutes[index]!, candidateMinutes[next]!) <
        MIN_SCHEDULER_SPACING_MINUTES
      ) {
        return {
          candidateMinutes: candidateMinutes[next]!,
          existingMinutes: candidateMinutes[index]!,
          existing: {
            id: "",
            name: "Jadwal ini",
            triggerType: candidate.triggerType,
            cronExpression: candidate.cronExpression,
            configuration: candidate.configuration,
          },
        };
      }
    }
  }
  for (const item of existing) {
    for (const candidateMinute of candidateMinutes) {
      for (const existingMinute of schedulerRunMinutes(item)) {
        if (spacingMinutes(candidateMinute, existingMinute) < MIN_SCHEDULER_SPACING_MINUTES) {
          return {
            candidateMinutes: candidateMinute,
            existingMinutes: existingMinute,
            existing: item,
          };
        }
      }
    }
  }
  return null;
}

export function formatScheduleMinute(value: number) {
  const hour = Math.floor(value / 60)
    .toString()
    .padStart(2, "0");
  const minute = (value % 60).toString().padStart(2, "0");
  return `${hour}:${minute}`;
}
