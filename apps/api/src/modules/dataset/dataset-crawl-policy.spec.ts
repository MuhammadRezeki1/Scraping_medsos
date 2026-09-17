import {
  DATASET_HARVEST_BATCH_SIZE,
  DATASET_PLATFORM_SAFETY_CAP,
  adaptiveHarvestDecision,
  datasetKeywordCooldownRemaining,
  effectivePriority,
  harvestRequestForRound,
  incrementalWatermark,
  initialBackfillDateKeys,
  jakartaDateKey,
} from "./dataset-crawl-policy";

describe("dataset inter-keyword cooldown", () => {
  it("waits 10 minutes when the next keyword differs", () => {
    expect(
      datasetKeywordCooldownRemaining({
        previousKeywordId: "keyword-a",
        nextKeywordId: "keyword-b",
        previousFinishedAt: new Date("2026-08-27T00:00:00.000Z"),
        now: new Date("2026-08-27T00:00:12.000Z"),
      }),
    ).toBe(588_000);
  });

  it("does not delay another platform for the same keyword", () => {
    expect(
      datasetKeywordCooldownRemaining({
        previousKeywordId: "keyword-a",
        nextKeywordId: "keyword-a",
        previousFinishedAt: new Date("2026-08-27T00:00:00.000Z"),
        now: new Date("2026-08-27T00:00:01.000Z"),
      }),
    ).toBe(0);
  });
});

describe("Dataset today-first crawl policy", () => {
  it("uses the Jakarta calendar day and backfills only the six preceding days", () => {
    const now = new Date("2026-08-24T05:30:00.000Z");
    expect(jakartaDateKey(now)).toBe("2026-08-24");
    expect(initialBackfillDateKeys("2026-08-24")).toEqual([
      "2026-08-23",
      "2026-08-22",
      "2026-08-21",
      "2026-08-20",
      "2026-08-19",
      "2026-08-18",
    ]);
  });

  it("overlaps an incremental watermark without crossing local midnight", () => {
    const now = new Date("2026-08-24T08:00:00.000Z");
    expect(incrementalWatermark(new Date("2026-08-24T07:00:00.000Z"), now).toISOString()).toBe(
      "2026-08-24T06:30:00.000Z",
    );
    expect(incrementalWatermark(new Date("2026-08-23T16:30:00.000Z"), now).toISOString()).toBe(
      "2026-08-23T17:00:00.000Z",
    );
  });

  it("continues beyond one batch while unique yield remains productive", () => {
    const decision = adaptiveHarvestDecision("twitter", [
      { requested: DATASET_HARVEST_BATCH_SIZE, fetched: 50, newUnique: 47 },
    ]);
    expect(decision).toEqual({ stop: false, stopReason: null, nextRequest: 100 });
  });

  it("requires two consistently weak rounds before diminishing-return stop", () => {
    expect(
      adaptiveHarvestDecision("instagram", [{ requested: 50, fetched: 50, newUnique: 4 }]).stop,
    ).toBe(false);
    expect(
      adaptiveHarvestDecision("instagram", [
        { requested: 50, fetched: 50, newUnique: 4 },
        { requested: 100, fetched: 100, newUnique: 8 },
      ]),
    ).toEqual(expect.objectContaining({ stop: true, stopReason: "DIMINISHING_RETURN" }));
  });

  it("stops when the source returns less than the requested budget", () => {
    expect(
      adaptiveHarvestDecision("news", [{ requested: 50, fetched: 19, newUnique: 19 }]),
    ).toEqual(expect.objectContaining({ stop: true, stopReason: "SOURCE_EXHAUSTED" }));
  });

  it("runs at most three bounded TikTok keyword variants", () => {
    const perRun = harvestRequestForRound("tiktok", 100);
    expect(perRun).toBe(25);
    expect(
      adaptiveHarvestDecision("tiktok", [
        { requested: perRun, fetched: perRun, newUnique: perRun },
        { requested: perRun, fetched: perRun, newUnique: perRun },
      ]),
    ).toEqual(expect.objectContaining({ stop: false, nextRequest: perRun }));
    expect(
      adaptiveHarvestDecision("tiktok", [
        { requested: perRun, fetched: perRun, newUnique: perRun },
        { requested: perRun, fetched: perRun, newUnique: perRun },
        { requested: perRun, fetched: perRun, newUnique: perRun },
      ]),
    ).toEqual(expect.objectContaining({ stop: true, stopReason: "SAFETY_CAP" }));
    expect(DATASET_PLATFORM_SAFETY_CAP.tiktok).toBe(75);
  });

  it("prioritizes urgent bootstrap while aging keeps old due work competitive", () => {
    const now = new Date("2026-08-24T08:00:00.000Z");
    const bootstrap = effectivePriority({
      basePriority: 5,
      lifecycle: "BOOTSTRAPPING",
      scheduleUrgent: true,
      dueAt: now,
      now,
    });
    const aged = effectivePriority({
      basePriority: 5,
      lifecycle: "ACTIVE",
      scheduleUrgent: false,
      dueAt: new Date("2026-08-20T08:00:00.000Z"),
      now,
    });
    expect(bootstrap).toBeGreaterThan(aged);
    expect(aged).toBeGreaterThan(
      effectivePriority({
        basePriority: 5,
        lifecycle: "ACTIVE",
        scheduleUrgent: false,
        dueAt: now,
        now,
      }),
    );
  });
});
