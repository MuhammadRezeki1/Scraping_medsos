import {
  DATASET_KEYWORD_TARGET_PER_PLATFORM,
  datasetCycleDay,
  datasetCyclePlatformCursor,
  datasetKeywordId,
  datasetKeywordProgress,
  isKeywordProgressComplete,
  isKeywordCycleComplete,
  keywordProgressTotal,
  nextDatasetCycleAt,
  nextIncompleteKeywordPlatform,
} from "./dataset-keyword-progress";

describe("dataset keyword progress", () => {
  it("targets 50 valid posts for each of the four keyword platforms", () => {
    expect(DATASET_KEYWORD_TARGET_PER_PLATFORM).toBe(50);
  });

  it("keeps the best result for each platform without double counting retries", () => {
    const progress = datasetKeywordProgress([
      { platform: "instagram", output: { records: 8 } },
      { platform: "instagram", output: { records: 12 } },
      { platform: "tiktok", output: { records: DATASET_KEYWORD_TARGET_PER_PLATFORM + 5 } },
    ]);

    expect(progress.instagram).toBe(12);
    expect(progress.tiktok).toBe(DATASET_KEYWORD_TARGET_PER_PLATFORM);
    expect(keywordProgressTotal(progress)).toBe(12 + DATASET_KEYWORD_TARGET_PER_PLATFORM);
  });

  it("accumulates unique posts from later collection rounds", () => {
    const progress = datasetKeywordProgress([
      {
        platform: "news",
        output: { result: { items: [{ url: "https://news.test/1" }] } },
      },
      {
        platform: "news",
        output: {
          result: {
            items: [{ url: "https://news.test/1" }, { url: "https://news.test/2" }],
          },
        },
      },
    ]);

    expect(progress.news).toBe(2);
  });

  it("selects the next incomplete platform from the cursor", () => {
    const progress = datasetKeywordProgress([
      { platform: "instagram", output: { records: 20 } },
      { platform: "twitter", output: { records: 20 } },
    ]);

    expect(nextIncompleteKeywordPlatform(progress, 0)).toBe("instagram");
    expect(nextIncompleteKeywordPlatform(progress, 2)).toBe("twitter");
    expect(isKeywordProgressComplete(progress)).toBe(false);
  });

  it("extracts the keyword id only from a valid engine input", () => {
    expect(datasetKeywordId({ params: { dataset_keyword_id: "keyword-1" } })).toBe("keyword-1");
    expect(datasetKeywordId({ params: {} })).toBeNull();
  });

  it("uses the Jakarta hour for the hourly collector cycle", () => {
    expect(datasetCycleDay(new Date("2026-08-04T16:00:00.000Z"))).toBe("2026-08-04T23");
    expect(datasetCycleDay(new Date("2026-08-04T18:00:00.000Z"))).toBe("2026-08-05T01");
  });

  it("schedules the next cycle five minutes after the next Jakarta hour", () => {
    expect(nextDatasetCycleAt(new Date("2026-08-04T16:00:00.000Z")).toISOString()).toBe(
      "2026-08-04T17:05:00.000Z",
    );
    expect(nextDatasetCycleAt(new Date("2026-08-04T18:00:00.000Z")).toISOString()).toBe(
      "2026-08-04T19:05:00.000Z",
    );
  });

  it("starts a new hourly cycle from Instagram and then preserves round-robin progress", () => {
    expect(datasetCyclePlatformCursor(13, 0)).toBe(0);
    expect(datasetCyclePlatformCursor(13, 1)).toBe(13);
  });

  it("does not finish a cycle merely because every platform returned once", () => {
    expect(
      isKeywordCycleComplete([
        { platform: "instagram", output: { records: 3 } },
        { platform: "tiktok", output: { records: 0 } },
        { platform: "twitter", output: { records: 1 } },
        { platform: "news", output: { records: 0 } },
      ]),
    ).toBe(false);
  });

  it("finishes a cycle only after every engine supplies its full quota", () => {
    expect(
      isKeywordCycleComplete(
        ["instagram", "tiktok", "twitter", "news"].map((platform) => ({
          platform,
          output: { records: DATASET_KEYWORD_TARGET_PER_PLATFORM },
        })),
      ),
    ).toBe(true);
  });
});
