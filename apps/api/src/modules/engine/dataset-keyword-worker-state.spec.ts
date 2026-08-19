import { EngineDatasetIngestionService } from "./engine-dataset-ingestion.service";

describe("EngineDatasetIngestionService keyword state guards", () => {
  it("cannot overwrite an operator-paused or deleted keyword after cancellation", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const service = new EngineDatasetIngestionService({
      datasetKeyword: { updateMany },
    } as never);

    await service.markCancelled("workspace-1", {
      params: { dataset_keyword_id: "keyword-1" },
    });

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: "keyword-1",
        workspaceId: "workspace-1",
        active: true,
        pausedAt: null,
        deletedAt: null,
      },
      data: expect.objectContaining({ status: "WAITING" }),
    });
  });

  it("persists an explicit automatic pause after the retry limit", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new EngineDatasetIngestionService({
      datasetKeyword: {
        findFirst: jest.fn().mockResolvedValue({ retryCount: 5 }),
        updateMany,
      },
    } as never);

    await service.markFailed(
      "workspace-1",
      { actor: "keyword_search", params: { dataset_keyword_id: "keyword-1" } },
      "upstream failed",
    );

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          active: true,
          pausedAt: null,
          deletedAt: null,
        }),
        data: expect.objectContaining({
          active: false,
          status: "PAUSED",
          pauseReason: "max-retries",
          nextCrawlAt: null,
        }),
      }),
    );
  });
});
