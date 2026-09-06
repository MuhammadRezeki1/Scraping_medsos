import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { registerRoutes } from "../src/api/routes.js";

test("TikTok session API rejects a sixth session", async () => {
  const previousKey = process.env.ENGINE_API_KEY;
  process.env.ENGINE_API_KEY = "test-engine-key";
  const app = Fastify();
  let saveCalls = 0;
  const runner = {
    sessionStatus: async () => ({
      data: {
        exists: true,
        sessions: Array.from({ length: 5 }, (_, index) => ({
          id: `tt-${index + 1}`,
          verification_status: "verified",
        })),
      },
    }),
    saveSession: async () => {
      saveCalls += 1;
    },
  };
  registerRoutes(app, {}, runner);

  try {
    const response = await app.inject({
      method: "POST",
      url: "/session",
      headers: { authorization: "Bearer test-engine-key" },
      payload: { cookies: [] },
    });

    assert.equal(response.statusCode, 409);
    assert.match(response.json().error, /Maksimal 5 session TikTok/);
    assert.equal(saveCalls, 0);
  } finally {
    await app.close();
    if (previousKey === undefined) delete process.env.ENGINE_API_KEY;
    else process.env.ENGINE_API_KEY = previousKey;
  }
});
