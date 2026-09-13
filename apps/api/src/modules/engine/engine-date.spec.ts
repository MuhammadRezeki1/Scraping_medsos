import { EngineService, jakartaCalendarDate } from "./engine.service";

describe("engine date boundaries", () => {
  it("uses the Jakarta calendar day around the UTC date boundary", () => {
    expect(jakartaCalendarDate(new Date("2026-08-01T18:30:00.000Z"))).toBe("2026-08-02");
    expect(jakartaCalendarDate(new Date("2026-08-02T16:59:59.000Z"))).toBe("2026-08-02");
    expect(jakartaCalendarDate(new Date("2026-08-02T17:00:00.000Z"))).toBe("2026-08-03");
  });

  it("does not reintroduce date defaults for all-available Dataset harvesting", () => {
    const service = new EngineService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const normalized = (
      service as unknown as {
        normalizeSearchInput(
          platform: string,
          input: {
            actor: string;
            mode: "async";
            params: Record<string, unknown>;
          },
        ): { params: Record<string, unknown> };
      }
    ).normalizeSearchInput("twitter", {
      actor: "twitter_search_tweets",
      mode: "async",
      params: {
        keyword: "ruu AND perampasan AND aset",
        collection_window: "all_available",
        relevance_mode: "broad",
        date_from: "2026-08-21",
        date_to: "2026-09-03",
        dateFrom: "2026-08-21",
        dateTo: "2026-09-03",
        since: "2026-08-21",
        until: "2026-09-04",
        lookback_days: 14,
        lookbackDays: 14,
        days: 14,
        watermark_from: "2026-08-20T00:00:00.000Z",
        watermarkFrom: "2026-08-20T00:00:00.000Z",
        start_date: "2026-08-21",
        end_date: "2026-09-03",
        startDate: "2026-08-21",
        endDate: "2026-09-03",
      },
    });

    expect(normalized.params).toMatchObject({
      collection_window: "all_available",
      keyword: "ruu AND perampasan AND aset -filter:retweets",
      search_scope: "broad",
    });
    for (const key of [
      "date_from",
      "date_to",
      "dateFrom",
      "dateTo",
      "since",
      "until",
      "lookback_days",
      "lookbackDays",
      "days",
      "watermark_from",
      "watermarkFrom",
      "start_date",
      "end_date",
      "startDate",
      "endDate",
    ]) {
      expect(normalized.params).not.toHaveProperty(key);
    }
  });
});
