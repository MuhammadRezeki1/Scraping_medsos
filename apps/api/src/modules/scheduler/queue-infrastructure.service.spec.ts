import { QueueInfrastructureService } from "./queue-infrastructure.service";

describe("QueueInfrastructureService", () => {
  it("keeps scheduler mission prefetch serialized when higher concurrency is requested", async () => {
    const service = new QueueInfrastructureService({} as never, {} as never);
    const channel = {
      prefetch: jest.fn(async () => undefined),
    };
    (
      service as unknown as {
        rabbitChannel: typeof channel;
      }
    ).rabbitChannel = channel;

    await service.applyConcurrency(12);

    expect(channel.prefetch).toHaveBeenCalledWith(1);
    expect((service as unknown as { prefetchCount(): number }).prefetchCount()).toBe(1);
  });

  it("keeps a later scheduler mission waiting until the distributed lease is released", async () => {
    const service = new QueueInfrastructureService({} as never, {} as never);
    const internals = service as unknown as {
      redis: {
        status: string;
        ping(): Promise<string>;
        disconnect(): void;
        set(key: string, token: string): Promise<"OK" | null>;
        eval(script: string, count: number, key: string, token: string): Promise<number>;
      };
      delay(milliseconds: number): Promise<void>;
      withExecutionLease<T>(operation: () => Promise<T>): Promise<T>;
    };
    internals.redis.disconnect();
    let heldToken: string | null = null;
    internals.redis = {
      status: "ready",
      ping: jest.fn(async () => "PONG"),
      disconnect: () => undefined,
      set: jest.fn(async (_key: string, token: string) => {
        if (heldToken) return null;
        heldToken = token;
        return "OK";
      }),
      eval: jest.fn(async (script: string, _count: number, _key: string, token: string) => {
        if (script.includes("del") && heldToken === token) heldToken = null;
        return 1;
      }),
    };
    internals.delay = async () => new Promise((resolve) => setTimeout(resolve, 1));

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const order: string[] = [];
    const first = internals.withExecutionLease(async () => {
      order.push("first-start");
      await firstGate;
      order.push("first-end");
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = internals.withExecutionLease(async () => {
      order.push("second-start");
    });
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(order).toEqual(["first-start"]);
    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual(["first-start", "first-end", "second-start"]);
  });
});
