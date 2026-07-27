import { ConflictException } from "@nestjs/common";
import { InvestigationStatus } from "@prisma/client";
import { InvestigationService } from "./investigation.service";

describe("InvestigationService lifecycle", () => {
  const repository = {
    findById: jest.fn(),
    transition: jest.fn(),
  };
  const audit = { record: jest.fn() };
  const service = new InvestigationService(
    repository as never,
    audit as never,
  );

  beforeEach(() => jest.clearAllMocks());

  it("rejects an invalid DRAFT to RUNNING transition", async () => {
    repository.findById.mockResolvedValue({
      id: "investigation-1",
      workspaceId: "workspace-a",
      status: InvestigationStatus.DRAFT,
    });

    await expect(
      service.start("workspace-a", "user-1", "investigation-1"),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.transition).not.toHaveBeenCalled();
  });

  it("passes workspace scope into a valid transition", async () => {
    repository.findById.mockResolvedValue({
      id: "investigation-1",
      workspaceId: "workspace-a",
      status: InvestigationStatus.READY,
    });
    repository.transition.mockResolvedValue({
      id: "investigation-1",
      status: InvestigationStatus.RUNNING,
    });
    audit.record.mockResolvedValue(undefined);

    await service.start("workspace-a", "user-1", "investigation-1");

    expect(repository.transition).toHaveBeenCalledWith(
      "workspace-a",
      "investigation-1",
      InvestigationStatus.RUNNING,
      "Investigation started",
    );
  });

  it("runs a draft investigation through READY before RUNNING", async () => {
    repository.findById
      .mockResolvedValueOnce({
        id: "investigation-1",
        workspaceId: "workspace-a",
        status: InvestigationStatus.DRAFT,
      })
      .mockResolvedValueOnce({
        id: "investigation-1",
        workspaceId: "workspace-a",
        status: InvestigationStatus.DRAFT,
      })
      .mockResolvedValueOnce({
        id: "investigation-1",
        workspaceId: "workspace-a",
        status: InvestigationStatus.READY,
      });
    repository.transition
      .mockResolvedValueOnce({
        id: "investigation-1",
        status: InvestigationStatus.READY,
      })
      .mockResolvedValueOnce({
        id: "investigation-1",
        status: InvestigationStatus.RUNNING,
      });
    audit.record.mockResolvedValue(undefined);

    await service.run("workspace-a", "user-1", "investigation-1");

    expect(repository.transition).toHaveBeenNthCalledWith(
      1,
      "workspace-a",
      "investigation-1",
      InvestigationStatus.READY,
      "Investigation ready",
    );
    expect(repository.transition).toHaveBeenNthCalledWith(
      2,
      "workspace-a",
      "investigation-1",
      InvestigationStatus.RUNNING,
      "Investigation started",
    );
  });
});
