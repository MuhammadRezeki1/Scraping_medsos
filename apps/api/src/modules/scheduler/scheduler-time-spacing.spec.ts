import { SchedulerTriggerType } from "@prisma/client";
import {
  findSchedulerTimingConflict,
  schedulerRunMinutes,
  spacingMinutes,
} from "./scheduler-time-spacing";

const daily = (name: string, scheduleTimes: Array<{ hour: number; minute: number }>) => ({
  id: name,
  name,
  triggerType: SchedulerTriggerType.CRON,
  cronExpression: null,
  configuration: { scheduleTimes },
});

describe("scheduler time spacing", () => {
  it("rejects duplicate and near times, including across midnight", () => {
    expect(
      findSchedulerTimingConflict(daily("baru", [{ hour: 13, minute: 0 }]), [
        daily("lama", [{ hour: 13, minute: 29 }]),
      ]),
    ).not.toBeNull();
    expect(
      findSchedulerTimingConflict(daily("baru", [{ hour: 23, minute: 50 }]), [
        daily("lama", [{ hour: 0, minute: 10 }]),
      ]),
    ).not.toBeNull();
  });

  it("allows exactly 30 minutes and checks multiple slots in one schedule", () => {
    expect(spacingMinutes(13 * 60, 13 * 60 + 30)).toBe(30);
    expect(
      findSchedulerTimingConflict(daily("baru", [{ hour: 13, minute: 0 }]), [
        daily("lama", [{ hour: 13, minute: 30 }]),
      ]),
    ).toBeNull();
    expect(
      findSchedulerTimingConflict(
        daily("baru", [
          { hour: 8, minute: 0 },
          { hour: 8, minute: 15 },
        ]),
        [],
      ),
    ).not.toBeNull();
  });

  it("falls back to finite cron fields when no scheduleTimes are stored", () => {
    expect(
      schedulerRunMinutes({
        triggerType: SchedulerTriggerType.CRON,
        cronExpression: "0,30 8,13 * * *",
        configuration: null,
      }),
    ).toEqual([480, 510, 780, 810]);
  });
});
