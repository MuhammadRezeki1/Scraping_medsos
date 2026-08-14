import { EngineRuntimeService, requiresExclusiveEngineCapacity } from "./engine-runtime.service";
import type { EngineRepository } from "./engine.repository";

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

  it("exposes disabled automation so permanent deployments query the live engine", () => {
    const service = new EngineRuntimeService({} as EngineRepository);

    expect(service.automationEnabled()).toBe(false);
  });
});
