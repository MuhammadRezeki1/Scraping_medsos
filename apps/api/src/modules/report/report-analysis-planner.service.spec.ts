import { ReportAnalysisPlannerService } from "./report-analysis-planner.service";

describe("ReportAnalysisPlannerService", () => {
  const planner = new ReportAnalysisPlannerService();

  afterEach(() => {
    delete process.env.AI_ANALYSIS_SMALL_RECORD_LIMIT;
    delete process.env.AI_ANALYSIS_SMALL_TEXT_LIMIT;
    delete process.env.AI_ANALYSIS_LARGE_RECORD_LIMIT;
    delete process.env.AI_ANALYSIS_LARGE_TEXT_LIMIT;
    delete process.env.AI_ANALYSIS_CHUNK_SIZE;
    delete process.env.AI_ANALYSIS_MAX_CHUNKS;
  });

  it("uses direct analysis for a small dataset", () => {
    const sources = [{ platform: "news", caption: "Satu sumber" }];
    const plan = planner.plan(sources);

    expect(plan.strategy).toBe("small");
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunks[0]?.sources).toEqual(sources);
  });

  it("accounts for analysis stage complexity when selecting a strategy", () => {
    const sources = [{ platform: "news", caption: "Ringkasan singkat" }];

    expect(planner.plan(sources, 4).strategy).toBe("small");
    expect(planner.plan(sources, 160).strategy).not.toBe("small");
  });

  it("creates platform-aware dynamic chunks without losing records", () => {
    process.env.AI_ANALYSIS_SMALL_RECORD_LIMIT = "2";
    process.env.AI_ANALYSIS_CHUNK_SIZE = "5";
    const sources = [
      {
        platform: "instagram",
        id: "ig-1",
        topComments: Array.from({ length: 7 }, (_, index) => ({ id: `ig-c-${index}` })),
      },
      {
        platform: "twitter",
        id: "x-1",
        topComments: Array.from({ length: 3 }, (_, index) => ({ id: `x-c-${index}` })),
      },
    ];

    const plan = planner.plan(sources);
    const plannedCommentIds = plan.chunks
      .flatMap((chunk) => chunk.sources)
      .flatMap((source) => (Array.isArray(source.topComments) ? source.topComments : []))
      .map((comment) => (comment as { id: string }).id);

    expect(plan.strategy).toBe("medium");
    expect(new Set(plan.chunks.map((chunk) => chunk.platform))).toEqual(
      new Set(["instagram", "twitter"]),
    );
    expect(plannedCommentIds).toHaveLength(10);
    expect(new Set(plannedCommentIds).size).toBe(10);
  });

  it("raises effective chunk size instead of dropping records at max chunks", () => {
    process.env.AI_ANALYSIS_SMALL_RECORD_LIMIT = "1";
    process.env.AI_ANALYSIS_CHUNK_SIZE = "5";
    process.env.AI_ANALYSIS_MAX_CHUNKS = "2";
    const sources = [
      {
        platform: "instagram",
        topComments: Array.from({ length: 18 }, (_, index) => ({ id: `c-${index}` })),
      },
    ];

    const plan = planner.plan(sources);
    const comments = plan.chunks
      .flatMap((chunk) => chunk.sources)
      .flatMap((source) => (Array.isArray(source.topComments) ? source.topComments : []));

    expect(plan.chunks.length).toBeLessThanOrEqual(2);
    expect(comments).toHaveLength(18);
  });
});
