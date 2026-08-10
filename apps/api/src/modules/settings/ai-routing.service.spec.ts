import { AiRoutingService } from "./ai-routing.service";

describe("AiRoutingService", () => {
  const originalEncryptionKey = process.env.AI_ROUTER_ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.AI_ROUTER_ENCRYPTION_KEY = "test-only-routing-encryption-key";
    jest.restoreAllMocks();
  });

  afterAll(() => {
    if (originalEncryptionKey === undefined) delete process.env.AI_ROUTER_ENCRYPTION_KEY;
    else process.env.AI_ROUTER_ENCRYPTION_KEY = originalEncryptionKey;
  });

  it("discovers combos after saving the encrypted API key and requires an explicit selection", async () => {
    let storedValue: unknown = null;
    const prisma = {
      applicationSetting: {
        findUnique: jest.fn(async () => (storedValue === null ? null : { value: storedValue })),
        upsert: jest.fn(async (args: { update: { value: unknown } }) => {
          storedValue = args.update.value;
          return { value: storedValue };
        }),
      },
    };
    jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ id: "analyst" }, { id: "ComboChatBot" }, { id: "analyst" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const service = new AiRoutingService(prisma as never);

    const created = await service.create({
      name: "9Router utama",
      baseUrl: "https://9router.netkrida.cloud/v1",
      apiKey: "sk-test-routing-key",
      priority: 100,
    });

    expect(created).toMatchObject({
      combo: "",
      enabled: false,
      availableCombos: ["analyst", "ComboChatBot"],
      apiKeyConfigured: true,
    });
    expect(JSON.stringify(storedValue)).not.toContain("sk-test-routing-key");

    const selected = await service.update(created.id, { combo: "analyst", enabled: true });
    expect(selected).toMatchObject({ combo: "analyst", enabled: true });
    await expect(service.candidates()).resolves.toEqual([
      expect.objectContaining({ id: created.id, model: "analyst" }),
    ]);
  });

  it("disables an exhausted combo so it cannot be selected as an AI candidate", async () => {
    let storedValue: unknown = null;
    const prisma = {
      applicationSetting: {
        findUnique: jest.fn(async () => (storedValue === null ? null : { value: storedValue })),
        upsert: jest.fn(async (args: { update: { value: unknown } }) => {
          storedValue = args.update.value;
          return { value: storedValue };
        }),
      },
    };
    jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: "analyst" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const service = new AiRoutingService(prisma as never);
    const route = await service.create({
      name: "9Router utama",
      baseUrl: "https://9router.netkrida.cloud/v1",
      combo: "analyst",
      apiKey: "sk-test-routing-key",
      enabled: true,
    });

    await service.recordProviderFailure(
      route.id,
      402,
      "insufficient token quota: balance depleted",
    );

    expect(await service.list()).toEqual([
      expect.objectContaining({
        enabled: false,
        quotaStatus: "exhausted",
      }),
    ]);
    await expect(service.candidates()).resolves.toEqual([]);
  });

  it("marks HTTP 401 as an authorization failure and removes the route from candidates", async () => {
    let storedValue: unknown = null;
    const prisma = {
      applicationSetting: {
        findUnique: jest.fn(async () => (storedValue === null ? null : { value: storedValue })),
        upsert: jest.fn(async (args: { update: { value: unknown } }) => {
          storedValue = args.update.value;
          return { value: storedValue };
        }),
      },
    };
    jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: "analyst" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const service = new AiRoutingService(prisma as never);
    const route = await service.create({
      name: "9Router utama",
      baseUrl: "https://9router.netkrida.cloud/v1",
      combo: "analyst",
      apiKey: "sk-test-routing-key",
      enabled: true,
    });

    await service.recordProviderFailure(route.id, 401, "invalid API key");

    expect(await service.list()).toEqual([
      expect.objectContaining({
        enabled: false,
        quotaStatus: "auth_failed",
        lastTestStatus: "failed",
        quotaMessage: expect.stringContaining("API key"),
      }),
    ]);
    await expect(service.candidates()).resolves.toEqual([]);
  });

  it("persists a clear authorization diagnostic when the live combo test returns HTTP 401", async () => {
    let storedValue: unknown = null;
    const prisma = {
      applicationSetting: {
        findUnique: jest.fn(async () => (storedValue === null ? null : { value: storedValue })),
        upsert: jest.fn(async (args: { update: { value: unknown } }) => {
          storedValue = args.update.value;
          return { value: storedValue };
        }),
      },
    };
    jest.spyOn(global, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/models")) {
        return new Response(JSON.stringify({ data: [{ id: "analyst" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: { message: "invalid API key" } }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    });
    const service = new AiRoutingService(prisma as never);
    const route = await service.create({
      name: "9Router utama",
      baseUrl: "https://9router.netkrida.cloud/v1",
      combo: "analyst",
      apiKey: "sk-test-routing-key",
      enabled: true,
    });

    await expect(service.test(route.id)).rejects.toThrow("Otorisasi provider ditolak");
    expect(await service.list()).toEqual([
      expect.objectContaining({
        enabled: false,
        quotaStatus: "auth_failed",
        lastTestStatus: "failed",
        lastTestMessage: expect.stringContaining("API key"),
      }),
    ]);
  });

  it("validates a real chat completion before reporting an applied combo as healthy", async () => {
    let storedValue: unknown = null;
    const prisma = {
      applicationSetting: {
        findUnique: jest.fn(async () => (storedValue === null ? null : { value: storedValue })),
        upsert: jest.fn(async (args: { update: { value: unknown } }) => {
          storedValue = args.update.value;
          return { value: storedValue };
        }),
      },
    };
    jest.spyOn(global, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/models")) {
        return new Response(JSON.stringify({ data: [{ id: "gpt", owned_by: "combo" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { role: "assistant", content: "OK" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const service = new AiRoutingService(prisma as never);
    const route = await service.create({
      name: "9Router utama",
      baseUrl: "https://9router.netkrida.cloud/v1",
      apiKey: "sk-test-routing-key",
    });
    await service.update(route.id, { combo: "gpt", enabled: true });

    await expect(service.test(route.id)).resolves.toMatchObject({
      combo: "gpt",
      enabled: true,
      lastTestStatus: "healthy",
      quotaStatus: "available",
    });
    expect(global.fetch).toHaveBeenCalledWith(
      "https://9router.netkrida.cloud/v1/chat/completions",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
