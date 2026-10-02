import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { registerRoutes } from "../src/api/routes.js";

test("TikTok session API forwards the native eleventh-session capacity error", async () => {
  const previousKey = process.env.ENGINE_API_KEY;
  process.env.ENGINE_API_KEY = "test-engine-key";
  const app = Fastify();
  let saveCalls = 0;
  const runner = {
    saveSession: async () => {
      saveCalls += 1;
      const error = new Error(
        "Maksimal 10 session TikTok. Hapus satu slot sebelum menambahkan session baru.",
      );
      error.statusCode = 409;
      throw error;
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
    assert.match(response.json().error, /Maksimal 10 session TikTok/);
    assert.equal(saveCalls, 1);
  } finally {
    await app.close();
    if (previousKey === undefined) delete process.env.ENGINE_API_KEY;
    else process.env.ENGINE_API_KEY = previousKey;
  }
});

test("TikTok session API lets the native engine update an existing session at capacity", async () => {
  const previousKey = process.env.ENGINE_API_KEY;
  process.env.ENGINE_API_KEY = "test-engine-key";
  const app = Fastify();
  let saveCalls = 0;
  const runner = {
    saveSession: async () => {
      saveCalls += 1;
    },
    sessionStatus: async () => ({
      data: {
        exists: true,
        valid: true,
        slot_limit: 10,
        sessions: Array.from({ length: 10 }, (_, index) => ({
          id: `tt-${index + 1}`,
          status: "ready",
          verification_status: "verified",
        })),
      },
    }),
  };
  registerRoutes(app, {}, runner);

  try {
    const response = await app.inject({
      method: "POST",
      url: "/session",
      headers: { authorization: "Bearer test-engine-key" },
      payload: { cookies: [] },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().slotLimit, 10);
    assert.equal(saveCalls, 1);
  } finally {
    await app.close();
    if (previousKey === undefined) delete process.env.ENGINE_API_KEY;
    else process.env.ENGINE_API_KEY = previousKey;
  }
});

test("TikTok session API stays ready when one of several sessions is healthy", async () => {
  const previousKey = process.env.ENGINE_API_KEY;
  process.env.ENGINE_API_KEY = "test-engine-key";
  const app = Fastify();
  const runner = {
    sessionStatus: async () => ({
      data: {
        exists: true,
        valid: false,
        active_session_id: null,
        sessions: [
          { id: "tt-invalid", status: "invalid", verification_status: "failed" },
          { id: "tt-ready", status: "ready", verification_status: "verified" },
        ],
      },
    }),
  };
  registerRoutes(app, {}, runner);

  try {
    const response = await app.inject({
      method: "GET",
      url: "/session",
      headers: { authorization: "Bearer test-engine-key" },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().ready, true);
    assert.equal(response.json().status, "degraded");
    assert.equal(response.json().healthySessionCount, 1);
    assert.equal(response.json().searchHealthySessionCount, 1);
    assert.equal(response.json().verifiedSessionCount, 1);
  } finally {
    await app.close();
    if (previousKey === undefined) delete process.env.ENGINE_API_KEY;
    else process.env.ENGINE_API_KEY = previousKey;
  }
});
