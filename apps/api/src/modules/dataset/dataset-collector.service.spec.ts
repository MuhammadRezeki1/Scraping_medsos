import { scheduledMissionNeedsEngine } from "./dataset-collector.service";

describe("DatasetCollectorService scheduled mission priority", () => {
  it("keeps collector blocked while Schedule Report can still use an engine", () => {
    expect(scheduledMissionNeedsEngine(null)).toBe(true);
    expect(scheduledMissionNeedsEngine({ currentPlatform: null, progress: 1 })).toBe(true);
    expect(scheduledMissionNeedsEngine({ currentPlatform: "instagram", progress: 30 })).toBe(true);
    expect(scheduledMissionNeedsEngine({ currentPlatform: "tiktok", progress: 70 })).toBe(true);
  });

  it("releases collector after Schedule Report enters the engine-free report phase", () => {
    expect(
      scheduledMissionNeedsEngine({
        currentPlatform: "report",
        currentTask: "Menyusun analisis dan laporan eksekutif",
        progress: 97,
      }),
    ).toBe(false);
    expect(scheduledMissionNeedsEngine({ currentPlatform: "completed", progress: 100 })).toBe(
      false,
    );
  });
});
