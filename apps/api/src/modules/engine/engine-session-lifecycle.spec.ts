import type { EngineSessionStatus } from "@sios/engine-contracts";
import { EngineService } from "./engine.service";

function createService(status: EngineSessionStatus, previousValue?: Record<string, unknown>) {
  const repository = {
    findByPlatform: jest.fn(async () => ({ id: "engine-instagram" })),
    saveSessionMetadata: jest.fn(async () => undefined),
    sessionMetadata: jest.fn(async () =>
      previousValue ? { value: previousValue, updatedAt: new Date("2026-09-06T10:00:00Z") } : null,
    ),
  };
  const alerts = {
    resolveEngineSessionAlerts: jest.fn(async () => 1),
    notifyEngineRecovery: jest.fn(async () => undefined),
    notifyEngineAction: jest.fn(async () => undefined),
  };
  const orchestrator = {
    updateSession: jest.fn(async () => status),
    sessionStatus: jest.fn(async () => status),
  };
  const service = new EngineService(
    repository as never,
    { record: jest.fn(async () => undefined) } as never,
    orchestrator as never,
    {} as never,
    alerts as never,
    { automationEnabled: jest.fn(() => false) } as never,
  );
  return { service, repository, alerts, orchestrator };
}

describe("EngineService session verification lifecycle", () => {
  it("announces recovery only when every session is verified", async () => {
    const status: EngineSessionStatus = {
      platform: "instagram",
      supported: true,
      required: true,
      kind: "cookies",
      configured: true,
      status: "ready",
      message: "verified",
      healthySessionCount: 2,
      totalSessionCount: 2,
      sessions: ["one", "two"].map((id) => ({
        id,
        username: id,
        status: "ready",
        active: true,
        verificationStatus: "verified",
      })),
    };
    const { service, alerts } = createService(status);

    await service.updateSession("workspace-1", "user-1", "instagram", {
      kind: "cookies",
      payload: { cookies: [] },
    });

    expect(alerts.resolveEngineSessionAlerts).toHaveBeenCalledWith(
      "workspace-1",
      "instagram",
      "user-1",
    );
    expect(alerts.notifyEngineRecovery).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Semua 2 sesi instagram aman dan terverifikasi." }),
    );
    expect(alerts.notifyEngineAction).not.toHaveBeenCalled();
  });

  it("keeps an action alert active for a degraded session pool", async () => {
    const status: EngineSessionStatus = {
      platform: "instagram",
      supported: true,
      required: true,
      kind: "cookies",
      configured: true,
      status: "degraded",
      message: "one session rejected",
      healthySessionCount: 1,
      totalSessionCount: 2,
      sessions: [
        {
          id: "healthy",
          username: "healthy",
          status: "ready",
          active: true,
          verificationStatus: "verified",
        },
        {
          id: "rejected",
          username: "rejected",
          status: "invalid",
          active: false,
          verificationStatus: "failed",
        },
      ],
    };
    const { service, alerts } = createService(status);

    await service.updateSession("workspace-1", "user-1", "instagram", {
      kind: "cookies",
      payload: { cookies: [] },
    });

    expect(alerts.notifyEngineAction).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "workspace-1",
        platform: "instagram",
        message: expect.stringContaining("1/2 sesi lolos verifikasi"),
      }),
    );
    expect(alerts.resolveEngineSessionAlerts).not.toHaveBeenCalled();
    expect(alerts.notifyEngineRecovery).not.toHaveBeenCalled();
  });

  it("resolves an invalid alert silently when background status refresh becomes healthy", async () => {
    const status: EngineSessionStatus = {
      platform: "instagram",
      supported: true,
      required: true,
      kind: "cookies",
      configured: true,
      status: "ready",
      message: "verified",
      healthySessionCount: 2,
      totalSessionCount: 2,
      sessions: ["one", "two"].map((id) => ({
        id,
        username: id,
        status: "ready",
        active: true,
        verificationStatus: "verified",
      })),
    };
    const { service, alerts } = createService(status, {
      configured: true,
      kind: "cookies",
      lastKnownStatus: "configured",
      healthySessionCount: 0,
      totalSessionCount: 2,
      sessions: ["one", "two"].map((id) => ({
        id,
        username: id,
        status: "ready",
        active: true,
        verificationStatus: "unchecked",
      })),
    });

    await service.sessionStatus("workspace-1", "instagram");

    expect(alerts.resolveEngineSessionAlerts).toHaveBeenCalledWith("workspace-1", "instagram");
    expect(alerts.notifyEngineRecovery).not.toHaveBeenCalled();
  });

  it("lets the platform engine distinguish an update from an eleventh session", async () => {
    const status: EngineSessionStatus = {
      platform: "instagram",
      supported: true,
      required: true,
      kind: "cookies",
      configured: true,
      status: "ready",
      message: "verified",
      healthySessionCount: 10,
      totalSessionCount: 10,
      sessions: Array.from({ length: 10 }, (_, index) => ({
        id: `session-${index + 1}`,
        username: `session-${index + 1}`,
        status: "ready" as const,
        active: true,
        verificationStatus: "verified" as const,
      })),
    };
    const { service, orchestrator } = createService(status, {
      configured: true,
      totalSessionCount: 10,
      sessions: status.sessions,
    });

    await service.updateSession("workspace-1", "user-1", "instagram", {
      kind: "cookies",
      payload: { cookies: [] },
    });

    expect(orchestrator.updateSession).toHaveBeenCalledTimes(1);
  });
});
