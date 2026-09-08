import { EngineExecutionGateService } from "./engine-execution-gate.service";

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
} {
  let resolvePromise: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}

describe("EngineExecutionGateService", () => {
  const originalSetting = process.env.ENGINE_GLOBAL_SERIAL_EXECUTION;

  beforeEach(() => {
    process.env.ENGINE_GLOBAL_SERIAL_EXECUTION = "true";
  });

  afterAll(() => {
    if (originalSetting === undefined) delete process.env.ENGINE_GLOBAL_SERIAL_EXECUTION;
    else process.env.ENGINE_GLOBAL_SERIAL_EXECUTION = originalSetting;
  });

  it("allows only one platform operation at a time", async () => {
    const gate = new EngineExecutionGateService();
    const first = deferred();
    const events: string[] = [];

    const instagram = gate.run("instagram", 3, async () => {
      events.push("instagram:start");
      await first.promise;
      events.push("instagram:end");
    });
    const tiktok = gate.run("tiktok", 3, async () => {
      events.push("tiktok:start");
    });

    await Promise.resolve();
    expect(events).toEqual(["instagram:start"]);
    first.resolve();
    await Promise.all([instagram, tiktok]);
    expect(events).toEqual(["instagram:start", "instagram:end", "tiktok:start"]);
  });

  it("orders waiting work by job priority, then FIFO across platforms", async () => {
    const gate = new EngineExecutionGateService();
    const blocker = deferred();
    const events: string[] = [];

    const active = gate.run("instagram", 5, async () => {
      await blocker.promise;
    });
    const news = gate.run("news", 3, async () => events.push("news"));
    const twitter = gate.run("twitter", 4, async () => events.push("twitter"));
    const tiktok = gate.run("tiktok", 4, async () => events.push("tiktok"));
    const instagram = gate.run("instagram", 4, async () => events.push("instagram"));

    blocker.resolve();
    await Promise.all([active, news, twitter, tiktok, instagram]);
    expect(events).toEqual(["twitter", "tiktok", "instagram", "news"]);
  });

  it("does not starve Twitter behind later Instagram and TikTok work", async () => {
    const gate = new EngineExecutionGateService();
    const blocker = deferred();
    const events: string[] = [];

    const active = gate.run("instagram", 5, async () => {
      await blocker.promise;
    });
    const instagramFirst = gate.run("instagram", 4, async () => events.push("instagram-1"));
    const tiktokFirst = gate.run("tiktok", 4, async () => events.push("tiktok-1"));
    const twitter = gate.run("twitter", 4, async () => events.push("twitter"));
    const instagramSecond = gate.run("instagram", 4, async () => events.push("instagram-2"));
    const tiktokSecond = gate.run("tiktok", 4, async () => events.push("tiktok-2"));

    blocker.resolve();
    await Promise.all([
      active,
      instagramFirst,
      tiktokFirst,
      twitter,
      instagramSecond,
      tiktokSecond,
    ]);
    expect(events).toEqual(["instagram-1", "tiktok-1", "twitter", "instagram-2", "tiktok-2"]);
  });

  it("serializes platform work across separate API gate instances", async () => {
    const shared = {
      status: "ready",
      token: null as string | null,
      on: jest.fn(),
      ping: jest.fn().mockResolvedValue("PONG"),
      set: jest.fn(async (_key: string, token: string) => {
        if (shared.token) return null;
        shared.token = token;
        return "OK";
      }),
      eval: jest.fn(async (script: string, _keys: number, _key: string, token: string) => {
        if (shared.token !== token) return 0;
        if (script.includes("del")) shared.token = null;
        return 1;
      }),
      disconnect: jest.fn(),
    };
    const configure = (gate: EngineExecutionGateService) => {
      Object.assign(gate as unknown as Record<string, unknown>, {
        distributedEnabled: true,
        redis: shared,
        delay: () => new Promise((resolve) => setTimeout(resolve, 0)),
      });
      return gate;
    };
    const firstGate = configure(new EngineExecutionGateService());
    const secondGate = configure(new EngineExecutionGateService());
    const blocker = deferred();
    const events: string[] = [];

    const first = firstGate.run("instagram", 5, async () => {
      events.push("instagram:start");
      await blocker.promise;
      events.push("instagram:end");
    });
    const second = secondGate.run("news", 5, async () => {
      events.push("news:start");
    });

    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(events).toEqual(["instagram:start"]);
    blocker.resolve();
    await Promise.all([first, second]);
    expect(events).toEqual(["instagram:start", "instagram:end", "news:start"]);
  });
});
