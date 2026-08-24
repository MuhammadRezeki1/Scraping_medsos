import { SchedulerController } from "./scheduler.controller";

describe("SchedulerController", () => {
  it("requests read access for an archived scheduler detail link", async () => {
    const service = {
      detail: jest.fn(async () => ({ id: "scheduler-archived" })),
    };
    const controller = new SchedulerController(service as never);

    await controller.detail("workspace-1", "scheduler-archived");

    expect(service.detail).toHaveBeenCalledWith("workspace-1", "scheduler-archived", {
      includeDeleted: true,
    });
  });
});
