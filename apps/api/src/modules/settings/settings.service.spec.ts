import { ConflictException, NotFoundException } from "@nestjs/common";
import { SettingsService } from "./settings.service";

describe("SettingsService user deletion", () => {
  const audit = { record: jest.fn().mockResolvedValue(undefined) };

  beforeEach(() => jest.clearAllMocks());

  it("does not let an operator delete the account currently in use", async () => {
    const service = new SettingsService({} as never, audit as never);

    await expect(service.deleteUser("workspace-1", "user-1", "user-1")).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it("rejects a user outside the active workspace", async () => {
    const repository = { findUser: jest.fn().mockResolvedValue(null) };
    const service = new SettingsService(repository as never, audit as never);

    await expect(service.deleteUser("workspace-1", "actor-1", "user-2")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("removes a non-manager user and records the audit event", async () => {
    const repository = {
      findUser: jest.fn().mockResolvedValue({
        id: "user-2",
        workspaces: [{ role: { name: "Viewer" } }],
      }),
      deleteUserFromWorkspace: jest
        .fn()
        .mockResolvedValue({ id: "user-2", deleted: true, deactivated: true }),
    };
    const service = new SettingsService(repository as never, audit as never);

    await expect(service.deleteUser("workspace-1", "actor-1", "user-2")).resolves.toEqual({
      id: "user-2",
      deleted: true,
      deactivated: true,
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user.delete", resourceId: "user-2" }),
    );
  });
});
