import { SchedulerClockService } from "./scheduler-clock.service";

describe("SchedulerClockService", () => {
  it("publishes due schedules in the priority/time order returned by the repository", async () => {
    const due = [
      { id: "high", workspaceId: "workspace-1", investigation: { createdBy: "user-1" } },
      { id: "normal", workspaceId: "workspace-1", investigation: { createdBy: "user-1" } },
      { id: "older", workspaceId: "workspace-1", investigation: { createdBy: "user-1" } },
    ];
    const repository = {
      findDue: jest.fn(async () => due),
      deferAfterClockFailure: jest.fn(async () => true),
    };
    const order: string[] = [];
    const scheduler = {
      run: jest.fn(async (_workspaceId: string, _userId: string, id: string) => {
        order.push(id);
        if (id === "normal") await Promise.resolve();
      }),
    };
    const service = new SchedulerClockService(repository as never, scheduler as never);

    await (service as unknown as { tick: () => Promise<void> }).tick();

    expect(order).toEqual(["high", "normal", "older"]);
  });

  it("defers a broken stale schedule and continues with the remaining due work", async () => {
    const due = [
      { id: "broken", workspaceId: "workspace-1", investigation: { createdBy: "user-1" } },
      { id: "healthy", workspaceId: "workspace-1", investigation: { createdBy: "user-1" } },
    ];
    const repository = {
      findDue: jest.fn(async () => due),
      deferAfterClockFailure: jest.fn(async () => true),
    };
    const scheduler = {
      run: jest.fn(async (_workspaceId: string, _userId: string, id: string) => {
        if (id === "broken") throw new Error("legacy state");
      }),
    };
    const service = new SchedulerClockService(repository as never, scheduler as never);

    await (service as unknown as { tick: () => Promise<void> }).tick();

    expect(repository.deferAfterClockFailure).toHaveBeenCalledWith(
      "workspace-1",
      "broken",
      expect.any(Date),
      "legacy state",
    );
    expect(scheduler.run).toHaveBeenCalledTimes(2);
    expect(scheduler.run).toHaveBeenLastCalledWith("workspace-1", "user-1", "healthy");
  });
});
