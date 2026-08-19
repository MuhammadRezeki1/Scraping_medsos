import "reflect-metadata";
import { PERMISSIONS_KEY } from "../../common/decorators/permissions.decorator";
import { DatasetController } from "./dataset.controller";

const MUTATING_METHODS = [
  "createKeyword",
  "updateKeyword",
  "deleteKeyword",
  "runAllKeywords",
  "runPriorityKeywords",
  "stopCollector",
  "runKeyword",
  "pauseKeyword",
  "resumeKeyword",
  "expandTopic",
  "permanent",
  "removePost",
  "createPostAnalysis",
  "createIssue",
  "refreshIssue",
  "removeIssue",
  "createAnalysis",
  "runAnalysisStep",
  "startAnalysisStepJob",
  "reanalyzeIssueIntelligence",
  "startIssueReanalysis",
  "comments",
  "whatsapp",
] as const;

describe("DatasetController authorization", () => {
  it.each(MUTATING_METHODS)("requires a write permission for %s", (methodName) => {
    const handler = DatasetController.prototype[methodName];
    const permissions = Reflect.getMetadata(PERMISSIONS_KEY, handler) as string[] | undefined;

    expect(permissions).toBeDefined();
    expect(permissions).not.toContain("monitoring.read");
    expect(permissions).not.toContain("system.monitor");
  });
});
