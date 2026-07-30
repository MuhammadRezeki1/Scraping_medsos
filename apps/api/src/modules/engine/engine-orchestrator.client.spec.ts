import type { EngineRuntimeService } from "./engine-runtime.service";
import { EngineOrchestratorClient } from "./engine-orchestrator.client";

describe("EngineOrchestratorClient runtime lifecycle", () => {
  const response = (payload: unknown) =>
    ({
      ok: true,
      status: 200,
      json: jest.fn(async () => payload),
    }) as unknown as Response;

  let fetchMock: jest.Mock;
  let runtime: {
    withEngine: jest.Mock;
  };
  let client: EngineOrchestratorClient;

  beforeEach(() => {
    fetchMock = jest.fn(async () => response({ jobId: "job-1", status: "queued" }));
    global.fetch = fetchMock;
    runtime = {
      withEngine: jest.fn(
        async (_platform: string, _reason: string, operation: () => Promise<unknown>) =>
          operation(),
      ),
    };
    client = new EngineOrchestratorClient(runtime as unknown as EngineRuntimeService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("auto-starts and holds the runtime for a crawl request", async () => {
    await client.crawl("instagram", { actor: "keyword_search", params: {} });

    expect(runtime.withEngine).toHaveBeenCalledWith("instagram", "crawl", expect.any(Function));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["list", () => client.list()],
    ["status", () => client.status("instagram", "job-1")],
    ["result", () => client.result("instagram", "job-1")],
  ])("does not start an engine for a read-only %s request", async (_name, operation) => {
    await operation();

    expect(runtime.withEngine).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
