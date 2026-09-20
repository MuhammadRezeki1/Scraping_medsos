import { AiRoutingService } from "./ai-routing.service";

describe("AiRoutingService", () => {
  const originalEncryptionKey = process.env.AI_ROUTER_ENCRYPTION_KEY;
  const originalAiApiKey = process.env.AI_API_KEY;
  const originalAiModel = process.env.AI_MODEL;
  const originalAiPreferredModel = process.env.AI_PREFERRED_MODEL;
  const originalAiApiBaseUrl = process.env.AI_API_BASE_URL;

  beforeEach(() => {
    process.env.AI_ROUTER_ENCRYPTION_KEY = "test-only-routing-encryption-key";
    // Unit tests create their own routes. Do not let the developer/runtime
    // .env silently inject a second environment-managed route into assertions.
    delete process.env.AI_API_KEY;
    delete process.env.AI_MODEL;
    delete process.env.AI_PREFERRED_MODEL;
    delete process.env.AI_API_BASE_URL;
    jest.restoreAllMocks();
  });

  afterEach(() => {
    if (originalAiApiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = originalAiApiKey;
    if (originalAiModel === undefined) delete process.env.AI_MODEL;
    else process.env.AI_MODEL = originalAiModel;
    if (originalAiPreferredModel === undefined) delete process.env.AI_PREFERRED_MODEL;
    else process.env.AI_PREFERRED_MODEL = originalAiPreferredModel;
    if (originalAiApiBaseUrl === undefined) delete process.env.AI_API_BASE_URL;
    else process.env.AI_API_BASE_URL = originalAiApiBaseUrl;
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
          data: [
            { id: "analyst", owned_by: "combo" },
            { id: "ComboChatBot", owned_by: "combo" },
            { id: "cx/gpt-5.5", owned_by: "cx" },
            { id: "analyst", owned_by: "combo" },
          ],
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

    jest.spyOn(global, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/models")) {
        return new Response(JSON.stringify({ data: [{ id: "analyst" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ status: "OK" }) } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const selected = await service.activate(created.id, "analyst");
    expect(selected).toMatchObject({ combo: "analyst", enabled: true });
    await expect(service.candidates()).resolves.toEqual([
      expect.objectContaining({
        id: `${created.id}::analyst`,
        routeId: created.id,
        model: "analyst",
      }),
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

  it("activates one combo exclusively and gives a switched combo a fresh circuit identity", async () => {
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
        return new Response(
          JSON.stringify({
            data: [
              { id: "combo-lama", owned_by: "combo" },
              { id: "combo-baru", owned_by: "combo" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"status":"OK"}' } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const service = new AiRoutingService(prisma as never);
    const first = await service.create({
      name: "Rute lama",
      baseUrl: "https://9router.netkrida.cloud/v1",
      apiKey: "sk-test-routing-key-one",
    });
    const second = await service.create({
      name: "Rute baru",
      baseUrl: "https://9router.netkrida.cloud/v1",
      apiKey: "sk-test-routing-key-two",
    });

    await service.activate(first.id, "combo-lama");
    await expect(service.candidates()).resolves.toEqual([
      expect.objectContaining({ id: `${first.id}::combo-lama`, model: "combo-lama" }),
    ]);

    await service.activate(second.id, "combo-baru");

    const routes = await service.list();
    expect(routes.filter((route) => route.enabled)).toEqual([
      expect.objectContaining({ id: second.id, combo: "combo-baru" }),
    ]);
    await expect(service.candidates()).resolves.toEqual([
      expect.objectContaining({
        id: `${second.id}::combo-baru`,
        routeId: second.id,
        model: "combo-baru",
      }),
    ]);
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

  it("rolls from a combo-specific HTTP 403 to the next healthy combo", async () => {
    const now = new Date().toISOString();
    let storedValue: unknown = [
      {
        id: "route-1",
        name: "9Router utama",
        baseUrl: "https://9router.netkrida.cloud/v1",
        combo: "blocked-combo",
        availableCombos: ["blocked-combo", "healthy-combo"],
        comboHealth: {
          "blocked-combo": { status: "healthy", checkedAt: now },
          "healthy-combo": { status: "healthy", checkedAt: now },
        },
        enabled: true,
        priority: 100,
        encryptedApiKey: "ciphertext",
        iv: "iv",
        authTag: "tag",
        createdAt: now,
        updatedAt: now,
      },
    ];
    const prisma = {
      applicationSetting: {
        findUnique: jest.fn(async () => ({ value: storedValue })),
        upsert: jest.fn(async (args: { update: { value: unknown } }) => {
          storedValue = args.update.value;
          return { value: storedValue };
        }),
      },
    };
    const service = new AiRoutingService(prisma as never);

    await service.recordProviderFailure(
      "route-1",
      403,
      "upstream model access denied",
      "blocked-combo",
    );

    await expect(service.list()).resolves.toEqual([
      expect.objectContaining({
        combo: "healthy-combo",
        enabled: true,
        quotaStatus: "available",
        lastTestStatus: "healthy",
        lastTestMessage: expect.stringContaining("rolling otomatis"),
        comboHealth: expect.arrayContaining([
          expect.objectContaining({ combo: "blocked-combo", status: "failed" }),
          expect.objectContaining({ combo: "healthy-combo", status: "healthy" }),
        ]),
      }),
    ]);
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
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: JSON.stringify({ status: "OK" }) } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const service = new AiRoutingService(prisma as never);
    const route = await service.create({
      name: "9Router utama",
      baseUrl: "https://9router.netkrida.cloud/v1",
      apiKey: "sk-test-routing-key",
    });
    await expect(service.activate(route.id, "gpt")).resolves.toMatchObject({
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

  it("exposes the VPS provider and persists a tested model switch without storing its API key", async () => {
    const originalApiKey = process.env.AI_API_KEY;
    const originalModel = process.env.AI_MODEL;
    process.env.AI_API_KEY = "environment-provider-key";
    process.env.AI_MODEL = "analyst";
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
        return new Response(
          JSON.stringify({
            data: [
              { id: "analyst", owned_by: "combo" },
              { id: "ChatabotMini", owned_by: "combo" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ status: "OK" }) } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const service = new AiRoutingService(prisma as never);

    await expect(service.list()).resolves.toEqual([
      expect.objectContaining({
        id: "environment",
        combo: "analyst",
        managedBy: "environment",
        deletable: false,
      }),
    ]);
    await expect(service.activate("environment", "ChatabotMini")).resolves.toMatchObject({
      combo: "ChatabotMini",
      enabled: true,
      lastTestStatus: "healthy",
    });
    await expect(service.candidates()).resolves.toEqual([
      expect.objectContaining({
        id: "environment::ChatabotMini",
        routeId: "environment",
        model: "ChatabotMini",
      }),
    ]);
    expect(JSON.stringify(storedValue)).not.toContain("environment-provider-key");

    if (originalApiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = originalApiKey;
    if (originalModel === undefined) delete process.env.AI_MODEL;
    else process.env.AI_MODEL = originalModel;
  });

  it("falls back to the environment provider when a VPS secret can no longer decrypt a route", async () => {
    const originalApiKey = process.env.AI_API_KEY;
    const originalModel = process.env.AI_MODEL;
    process.env.AI_API_KEY = "environment-provider-key";
    process.env.AI_MODEL = "environment-combo";
    let storedValue: unknown = [
      {
        id: "stale-route",
        name: "9Router lama",
        baseUrl: "https://9router.netkrida.cloud/v1",
        combo: "analyst",
        enabled: true,
        priority: 100,
        encryptedApiKey: "not-valid-ciphertext",
        iv: "not-valid-iv",
        authTag: "not-valid-tag",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    const prisma = {
      applicationSetting: {
        findUnique: jest.fn(async () => ({ value: storedValue })),
        upsert: jest.fn(async (args: { update: { value: unknown } }) => {
          storedValue = args.update.value;
          return { value: storedValue };
        }),
      },
    };
    const service = new AiRoutingService(prisma as never);

    await expect(service.candidates()).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "environment::environment-combo",
          routeId: "environment",
          model: "environment-combo",
          apiKey: "environment-provider-key",
        }),
      ]),
    );
    await expect(service.list()).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "stale-route",
          enabled: false,
          lastTestStatus: "failed",
          lastTestMessage: expect.stringContaining("tidak dapat didekripsi"),
        }),
        expect.objectContaining({
          id: "environment",
          combo: "environment-combo",
          managedBy: "environment",
        }),
      ]),
    );

    if (originalApiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = originalApiKey;
    if (originalModel === undefined) delete process.env.AI_MODEL;
    else process.env.AI_MODEL = originalModel;
  });

  it("keeps an enabled route available after a transient inference timeout", async () => {
    const originalApiKey = process.env.AI_API_KEY;
    const originalModel = process.env.AI_MODEL;
    process.env.AI_API_KEY = "environment-provider-key";
    process.env.AI_MODEL = "ChatabotMini";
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
        return new Response(JSON.stringify({ data: [{ id: "ChatabotMini" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("gateway timeout", { status: 524 });
    });
    const service = new AiRoutingService(prisma as never);

    await expect(service.test("environment")).rejects.toThrow("batas waktu");
    await expect(service.list()).resolves.toEqual([
      expect.objectContaining({
        id: "environment",
        enabled: true,
        lastTestStatus: "failed",
      }),
    ]);
    await expect(service.candidates()).resolves.toEqual([
      expect.objectContaining({ id: "environment::ChatabotMini", model: "ChatabotMini" }),
    ]);

    if (originalApiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = originalApiKey;
    if (originalModel === undefined) delete process.env.AI_MODEL;
    else process.env.AI_MODEL = originalModel;
  });

  it("rolls an enabled route to a healthy combo after a full route check", async () => {
    const originalApiKey = process.env.AI_API_KEY;
    const originalModel = process.env.AI_MODEL;
    process.env.AI_API_KEY = "environment-provider-key";
    process.env.AI_MODEL = "analyst";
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
    jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      if (String(input).endsWith("/models")) {
        return new Response(JSON.stringify({ data: [{ id: "analyst" }, { id: "ChatabotMini" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
      if (body.model === "analyst") return new Response("gateway timeout", { status: 524 });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"status":"OK"}' } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const service = new AiRoutingService(prisma as never);

    await expect(service.testAll("environment")).resolves.toMatchObject({
      enabled: true,
      combo: "ChatabotMini",
      lastTestStatus: "healthy",
      comboHealth: expect.arrayContaining([
        expect.objectContaining({ combo: "analyst", status: "failed" }),
        expect.objectContaining({ combo: "ChatabotMini", status: "healthy" }),
      ]),
    });
    await expect(service.list()).resolves.toEqual([
      expect.objectContaining({
        combo: "ChatabotMini",
        lastTestStatus: "healthy",
        comboHealth: expect.arrayContaining([
          expect.objectContaining({ combo: "analyst", status: "failed" }),
          expect.objectContaining({ combo: "ChatabotMini", status: "healthy" }),
        ]),
      }),
    ]);
    await expect(service.candidates()).resolves.toEqual([
      expect.objectContaining({
        id: "environment::ChatabotMini",
        routeId: "environment",
        model: "ChatabotMini",
      }),
    ]);

    if (originalApiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = originalApiKey;
    if (originalModel === undefined) delete process.env.AI_MODEL;
    else process.env.AI_MODEL = originalModel;
  });
});
