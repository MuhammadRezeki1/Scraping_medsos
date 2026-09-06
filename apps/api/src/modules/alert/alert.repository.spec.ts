import { AlertSeverity, AlertStatus } from "@prisma/client";
import { AlertRepository } from "./alert.repository";

describe("AlertRepository engine session lifecycle", () => {
  it("resolves the active disruption, records recovery, and allows a new cycle", async () => {
    const transaction = {
      alert: {
        findMany: jest.fn(async () => [{ id: "alert-first" }]),
        update: jest.fn(async () => ({ id: "alert-first" })),
      },
      alertHistory: { create: jest.fn(async () => undefined) },
    };
    const prisma = {
      alert: {
        findFirst: jest.fn(async () => null),
        create: jest.fn(async ({ data }: { data: unknown }) => data),
      },
      $transaction: jest.fn(async (callback: (client: typeof transaction) => unknown) =>
        callback(transaction),
      ),
    };
    const repository = new AlertRepository(prisma as never);

    await repository.createEngineActionAlert({
      workspaceId: "workspace-1",
      platform: "instagram",
      title: "Perbarui session instagram",
      message: "Session Instagram ditolak.",
      severity: AlertSeverity.HIGH,
    });
    await repository.resolveEngineSessionAlerts("workspace-1", "instagram", "user-1");
    await repository.createEngineRecoveryAlert({
      workspaceId: "workspace-1",
      platform: "instagram",
      message: "Semua 2 sesi instagram aman dan terverifikasi.",
      actorId: "user-1",
    });
    await repository.createEngineActionAlert({
      workspaceId: "workspace-1",
      platform: "instagram",
      title: "Perbarui session instagram",
      message: "Session Instagram kembali ditolak.",
      severity: AlertSeverity.HIGH,
    });

    expect(transaction.alert.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ source: "engine:instagram" }),
      }),
    );
    expect(transaction.alert.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: AlertStatus.RESOLVED }),
      }),
    );
    expect(prisma.alert.create).toHaveBeenCalledTimes(3);
    expect(prisma.alert.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          source: "engine:instagram:recovery",
          severity: AlertSeverity.INFO,
          status: AlertStatus.RESOLVED,
        }),
      }),
    );
    expect(prisma.alert.create).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        data: expect.objectContaining({ source: "engine:instagram" }),
      }),
    );
  });
});
