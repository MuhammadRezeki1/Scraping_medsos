import { requiresExclusiveEngineCapacity } from "./engine-runtime.service";

describe("EngineRuntimeService capacity policy", () => {
  it.each(["session-update", "session-clear"])(
    "allows %s while another platform job is active",
    (reason) => {
      expect(requiresExclusiveEngineCapacity(reason)).toBe(false);
    },
  );

  it.each(["crawl", "queued-job", "manual"])(
    "keeps %s exclusive to protect scraper capacity",
    (reason) => {
      expect(requiresExclusiveEngineCapacity(reason)).toBe(true);
    },
  );
});
