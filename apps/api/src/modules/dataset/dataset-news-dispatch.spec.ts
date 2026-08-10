import { DatasetService } from "./dataset.service";

describe("DatasetService News issue dispatch", () => {
  type DispatchIssueSources = (
    workspaceId: string,
    userId: string,
    analysisId: string,
    keywordId: string,
    masterTopicId: string,
    keyword: string,
    expandedTerms: string[],
    requiredTermGroups: string[][],
    options: {
      dispatchPlatform: "instagram" | "news";
      limits: Partial<Record<"instagram" | "news", number>>;
      query: { range: "14d"; relevanceMode: "broad" };
      queryVariantIndex: number;
    },
  ) => Promise<unknown>;

  function serviceWithCrawl(crawl: jest.Mock) {
    const service = Object.create(DatasetService.prototype) as DatasetService &
      Record<string, unknown>;
    Object.assign(service, {
      engines: { crawl },
      logger: { warn: jest.fn() },
      collectorInvestigation: jest.fn().mockResolvedValue({ id: "investigation-1" }),
    });
    return service;
  }

  function issueDispatcher(service: DatasetService): DispatchIssueSources {
    return Reflect.get(service, "dispatchIssueSources") as DispatchIssueSources;
  }

  it("dispatches News aliases while retaining official publisher filtering", async () => {
    const crawl = jest.fn().mockResolvedValue({ registryJobId: "job-news-1" });
    const service = serviceWithCrawl(crawl);

    await issueDispatcher(service).call(
      service,
      "workspace-1",
      "user-1",
      "analysis-1",
      "keyword-1",
      "topic-1",
      "Mayor Teddy",
      ["Mayor Teddy"],
      [],
      {
        dispatchPlatform: "news",
        limits: { news: 5 },
        query: { range: "14d", relevanceMode: "broad" },
        queryVariantIndex: 0,
      },
    );

    expect(crawl).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      "news",
      expect.objectContaining({
        actor: "keyword_search",
        priority: 5,
        params: expect.objectContaining({
          keyword:
            '"mayor teddy" OR "teddy indra wijaya" OR "teddy indra" OR "sekretaris kabinet teddy"',
          media_only: true,
          relevance_mode: "broad",
          issue_expanded_terms: [
            "mayor teddy",
            "teddy indra wijaya",
            "teddy indra",
            "sekretaris kabinet teddy",
            "seskab teddy",
          ],
          official_media_domains: expect.arrayContaining([
            "detik.com",
            "kompas.com",
            "antaranews.com",
          ]),
        }),
      }),
    );
  });

  it("does not apply News aliases or official-domain params to Instagram broad mode", async () => {
    const crawl = jest.fn().mockResolvedValue({ registryJobId: "job-instagram-1" });
    const service = serviceWithCrawl(crawl);

    await issueDispatcher(service).call(
      service,
      "workspace-1",
      "user-1",
      "analysis-1",
      "keyword-1",
      "topic-1",
      "Mayor Teddy",
      ["Mayor Teddy"],
      [],
      {
        dispatchPlatform: "instagram",
        limits: { instagram: 5 },
        query: { range: "14d", relevanceMode: "broad" },
        queryVariantIndex: 0,
      },
    );

    const params = crawl.mock.calls[0]?.[3]?.params;
    expect(params).toEqual(
      expect.objectContaining({
        keyword: "mayor teddy",
        media_only: false,
        issue_expanded_terms: ["Mayor Teddy"],
      }),
    );
    expect(params).not.toHaveProperty("official_media_domains");
  });
});
