import { JobStatus } from "@prisma/client";
import { DashboardRepository } from "./dashboard.repository";

describe("DashboardRepository", () => {
  it("reports only genuinely running collectors as active", async () => {
    const count = jest.fn(async () => 0);
    const findMany = jest.fn(async () => []);
    const engineJobCount = jest.fn(async (...args: unknown[]) => {
      void args;
      return 0;
    });
    const prisma = {
      $queryRaw: jest.fn(async () => []),
      $transaction: (operations: Array<Promise<unknown>>) => Promise.all(operations),
      datasetPost: { count, findMany, groupBy: jest.fn(async () => []) },
      datasetSnapshot: { count },
      datasetComment: { count },
      datasetKeyword: { count, findMany },
      engineJob: { count: engineJobCount, findMany },
      runtime: { count },
      masterTopic: { findMany },
      auditLog: { findMany },
    };

    await new DashboardRepository(prisma as never).summary("workspace-1");

    expect(engineJobCount.mock.calls[0]?.[0]).toEqual({
      where: { workspaceId: "workspace-1", status: JobStatus.RUNNING },
    });
  });
});
