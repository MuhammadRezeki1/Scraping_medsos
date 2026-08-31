import type { DailyScheduleSlot, SchedulerItem } from "../types/scheduler.types";

export const MIN_SCHEDULER_SPACING_MINUTES = 30;
const DAY_MINUTES = 24 * 60;

function slotsFor(item: Pick<SchedulerItem, "triggerType" | "cronExpression" | "configuration">) {
  if (item.triggerType !== "CRON") return [];
  const configured = (item.configuration as { scheduleTimes?: DailyScheduleSlot[] } | null)
    ?.scheduleTimes;
  if (configured?.length) return configured.map(({ hour, minute }) => hour * 60 + minute);
  const [minuteField, hourField] = (item.cronExpression ?? "").split(/\s+/);
  if (!minuteField || !hourField || minuteField === "*" || hourField === "*") return [];
  const minutes = minuteField.split(",").map(Number);
  const hours = hourField.split(",").map(Number);
  if (
    minutes.some((v) => !Number.isInteger(v) || v < 0 || v > 59) ||
    hours.some((v) => !Number.isInteger(v) || v < 0 || v > 23)
  )
    return [];
  return hours.flatMap((hour) => minutes.map((minute) => hour * 60 + minute));
}

function distance(left: number, right: number) {
  const difference = Math.abs(left - right);
  return Math.min(difference, DAY_MINUTES - difference);
}

export interface SchedulerTimeConflict {
  candidateMinutes: number;
  existingMinutes: number;
  existing: SchedulerItem | null;
}

export function findSchedulerTimeConflict(
  candidate: Pick<SchedulerItem, "triggerType" | "cronExpression" | "configuration">,
  existing: readonly SchedulerItem[],
): SchedulerTimeConflict | null {
  const candidateSlots = slotsFor(candidate);
  for (let i = 0; i < candidateSlots.length; i += 1) {
    for (let j = i + 1; j < candidateSlots.length; j += 1) {
      if (distance(candidateSlots[i]!, candidateSlots[j]!) < MIN_SCHEDULER_SPACING_MINUTES) {
        return {
          candidateMinutes: candidateSlots[j]!,
          existingMinutes: candidateSlots[i]!,
          existing: null,
        };
      }
    }
  }
  for (const item of existing) {
    for (const candidateMinutes of candidateSlots) {
      for (const existingMinutes of slotsFor(item)) {
        if (distance(candidateMinutes, existingMinutes) < MIN_SCHEDULER_SPACING_MINUTES) {
          return { candidateMinutes, existingMinutes, existing: item };
        }
      }
    }
  }
  return null;
}

export function formatSchedulerMinute(value: number) {
  return `${Math.floor(value / 60)
    .toString()
    .padStart(2, "0")}:${(value % 60).toString().padStart(2, "0")}`;
}

export function candidateSchedule(
  triggerType: SchedulerItem["triggerType"],
  scheduleTimes: readonly DailyScheduleSlot[],
  cronExpression?: string,
) {
  return {
    triggerType,
    cronExpression: cronExpression ?? null,
    configuration: { scheduleTimes },
  } as const;
}
