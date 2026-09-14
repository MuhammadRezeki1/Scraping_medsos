import { JobStatus } from "@prisma/client";
import { EngineService, hasEngineResultPayload } from "./engine.service";

describe("EngineService terminal ingestion", () => {
  it("distinguishes a terminal status envelope from a fetched result", () => {
    expect(hasEngineResultPayload(null)).toBe(false);
    expect(hasEngineResultPayload({ status: "completed", result: null })).toBe(false);
    expect(hasEngineResultPayload({ status: "completed", result: {} })).toBe(true);
    expect(
      hasEngineResultPayload({
        status: "completed",
        records: [],
        retrievedAt: "2026-09-14T10:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("does not ingest an incomplete terminal envelope", async () => {
    const dataset = { ingestCompleted: jest.fn(async () => undefined) };
    const service = new EngineService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      dataset as never,
    );
    const ingestTerminalResult = (
      service as unknown as {
        ingestTerminalResult: (
          workspaceId: string,
          platform: string,
          job: { status: JobStatus; input: object; output: object | null },
        ) => Promise<void>;
      }
    ).ingestTerminalResult.bind(service);

    await ingestTerminalResult("workspace-1", "tiktok", {
      status: JobStatus.COMPLETED,
      input: { actor: "video_comments" },
      output: { status: "completed", result: null },
    });
    expect(dataset.ingestCompleted).not.toHaveBeenCalled();

    const normalized = {
      status: "completed",
      records: [],
      retrievedAt: "2026-09-14T10:00:00.000Z",
    };
    await ingestTerminalResult("workspace-1", "tiktok", {
      status: JobStatus.COMPLETED,
      input: { actor: "video_comments" },
      output: normalized,
    });
    expect(dataset.ingestCompleted).toHaveBeenCalledTimes(1);
    expect(dataset.ingestCompleted).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      platform: "tiktok",
      jobInput: { actor: "video_comments" },
      output: normalized,
    });
  });
});
