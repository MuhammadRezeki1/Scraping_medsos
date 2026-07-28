import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { ScrapingAnalysisQueryDto, ScrapingRunsQueryDto } from "./scraping-monitoring.dto";

describe("ScrapingAnalysisQueryDto", () => {
  it.each(["report", "scheduler"] as const)("accepts the %s analysis source", async (source) => {
    const input = plainToInstance(ScrapingAnalysisQueryDto, {
      mode: "keyword",
      source,
      page: "1",
      pageSize: "6",
    });

    await expect(
      validate(input, {
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    ).resolves.toHaveLength(0);
  });

  it("rejects an unknown analysis source", async () => {
    const input = plainToInstance(ScrapingAnalysisQueryDto, {
      mode: "keyword",
      source: "unknown",
    });

    const errors = await validate(input, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    expect(errors.some((error) => error.property === "source")).toBe(true);
  });
});

describe("ScrapingRunsQueryDto", () => {
  it("accepts YouTube and the dashboard telemetry page size", async () => {
    const input = plainToInstance(ScrapingRunsQueryDto, {
      platform: "youtube",
      page: "1",
      pageSize: "50",
    });

    await expect(
      validate(input, {
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    ).resolves.toHaveLength(0);
  });
});
