import { SettingsRepository } from "./settings.repository";

describe("SettingsRepository role lifecycle", () => {
  it("hides retired roles from the access-control list", async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const repository = new SettingsRepository({ role: { findMany } } as never);

    await repository.listRoles();

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          NOT: {
            name: { in: ["Owner", "Operator", "Viewer"], mode: "insensitive" },
          },
        },
        include: expect.objectContaining({
          _count: { select: { users: true, memberships: true } },
        }),
      }),
    );
  });

  it("reassigns global and workspace roles before deleting a role", async () => {
    const transaction = {
      role: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValueOnce({ id: "role-custom", name: "Custom" })
          .mockResolvedValueOnce({ id: "role-analyst", name: "Analyst" }),
        delete: jest.fn().mockResolvedValue({ id: "role-custom" }),
      },
      user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      userWorkspace: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof transaction) => unknown) =>
        callback(transaction),
      ),
    };
    const repository = new SettingsRepository(prisma as never);

    await expect(repository.deleteRoleAndReassign("role-custom", "Analyst")).resolves.toEqual({
      id: "role-custom",
      name: "Custom",
      deleted: true,
      reassignedUsers: 1,
      reassignedMemberships: 2,
      fallbackRole: "Analyst",
    });
    expect(transaction.user.updateMany).toHaveBeenCalledWith({
      where: { roleId: "role-custom" },
      data: { roleId: "role-analyst" },
    });
    expect(transaction.userWorkspace.updateMany).toHaveBeenCalledWith({
      where: { roleId: "role-custom" },
      data: { roleId: "role-analyst" },
    });
    expect(transaction.role.delete).toHaveBeenCalledWith({ where: { id: "role-custom" } });
  });
});
