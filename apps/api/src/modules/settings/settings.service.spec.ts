import { ConflictException, NotFoundException } from "@nestjs/common";
import { SettingsService } from "./settings.service";

describe("SettingsService", () => {
  const audit = { record: jest.fn().mockResolvedValue(undefined) };

  beforeEach(() => jest.clearAllMocks());

  it("does not let a user delete the account currently in use", async () => {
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
        workspaces: [{ role: { name: "Analyst" } }],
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

  it.each(["Administrator", "Analyst"])("protects the %s system role", async (name) => {
    const repository = {
      findRole: jest.fn().mockResolvedValue({ id: "role-1", name }),
      deleteRoleAndReassign: jest.fn(),
    };
    const service = new SettingsService(repository as never, audit as never);

    await expect(service.deleteRole("workspace-1", "actor-1", "role-1")).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repository.deleteRoleAndReassign).not.toHaveBeenCalled();
  });

  it("reassigns users to Analyst before deleting a custom role", async () => {
    const repository = {
      findRole: jest.fn().mockResolvedValue({ id: "role-1", name: "Custom Role" }),
      deleteRoleAndReassign: jest.fn().mockResolvedValue({
        id: "role-1",
        name: "Custom Role",
        deleted: true,
        reassignedUsers: 1,
        reassignedMemberships: 2,
        fallbackRole: "Analyst",
      }),
    };
    const service = new SettingsService(repository as never, audit as never);

    await expect(service.deleteRole("workspace-1", "actor-1", "role-1")).resolves.toEqual(
      expect.objectContaining({ deleted: true, fallbackRole: "Analyst" }),
    );
    expect(repository.deleteRoleAndReassign).toHaveBeenCalledWith("role-1", "Analyst");
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "role.delete", resourceId: "role-1" }),
    );
  });

  it("rejects recreation of a retired role name", async () => {
    const repository = { createRole: jest.fn() };
    const service = new SettingsService(repository as never, audit as never);

    await expect(
      service.createRole("workspace-1", "actor-1", { name: " operator " }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.createRole).not.toHaveBeenCalled();
  });
});
