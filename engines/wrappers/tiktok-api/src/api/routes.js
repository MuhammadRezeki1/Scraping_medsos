import { timingSafeEqual } from "node:crypto";
import { JobNotFoundError } from "../application/job-service.js";
import { isReadySession } from "../infrastructure/tiktok-bridge-runner.js";

const SESSION_SLOT_LIMIT = 10;

function authorized(request) {
  const expected = process.env.ENGINE_API_KEY ?? "";
  const bearer = request.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  const supplied = bearer ?? request.headers["x-api-key"] ?? "";
  if (!expected) return { status: 503, message: "ENGINE_API_KEY is not configured" };
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(String(supplied));
  if (
    expectedBuffer.length !== suppliedBuffer.length ||
    !timingSafeEqual(expectedBuffer, suppliedBuffer)
  ) {
    return { status: 401, message: "Invalid engine API key" };
  }
  return null;
}

function response(job, result = null) {
  return {
    platform: job.platform,
    jobId: job.jobId,
    status: job.status,
    records: job.records,
    actor: job.actor,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    errorMessage: job.errorMessage,
    ...(result === null ? {} : { result }),
  };
}

function sessionResponse(payload) {
  const data = payload?.data ?? payload ?? {};
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  const verifiedSessionCount = sessions.filter(
    (session) => session?.verification_status === "verified",
  ).length;
  const healthySessionCount = sessions.filter((session) => isReadySession(session)).length;
  const searchHealthySessionCount = sessions.filter(
    (session) =>
      isReadySession(session) &&
      String(session?.search_status ?? "ready").toLowerCase() === "ready",
  ).length;
  const hasVerification = sessions.some((session) => session?.verification_status);
  const ready = hasVerification ? healthySessionCount > 0 : data.valid === true;
  const configured = data.exists === true;
  const status = ready
    ? healthySessionCount === sessions.length
      ? "ready"
      : "degraded"
    : configured
      ? "invalid"
      : "missing";
  return {
    platform: "tiktok",
    status,
    ready,
    sessionConfigured: configured,
    message: ready
      ? `${healthySessionCount} TikTok session siap digunakan`
      : (payload?.message ?? "TikTok session missing"),
    activeSessionId: data.active_session_id ?? null,
    sessions,
    healthySessionCount,
    searchHealthySessionCount,
    verifiedSessionCount,
    totalSessionCount: sessions.length,
    slotLimit: Number(data.slot_limit) || SESSION_SLOT_LIMIT,
    details: payload,
  };
}

export function registerRoutes(app, service, runner) {
  app.get("/health", async (_, reply) => {
    try {
      const upstream = await runner.health();
      return reply.send({
        platform: "tiktok",
        status: "healthy",
        ready: true,
        upstream,
      });
    } catch (error) {
      return reply.code(503).send({
        platform: "tiktok",
        status: "unavailable",
        ready: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/session", async (request, reply) => {
    const authError = authorized(request);
    if (authError) return reply.code(authError.status).send({ error: authError.message });
    return reply.send(sessionResponse(await runner.sessionStatus()));
  });

  app.post("/session", async (request, reply) => {
    const authError = authorized(request);
    if (authError) return reply.code(authError.status).send({ error: authError.message });
    try {
      await runner.saveSession(request.body);
    } catch (error) {
      const statusCode = Number(error?.statusCode);
      if (statusCode >= 400 && statusCode < 500) {
        return reply.code(statusCode).send({
          error: error instanceof Error ? error.message : String(error),
        });
      }
      throw error;
    }
    return reply.send(sessionResponse(await runner.sessionStatus()));
  });

  app.delete("/session", async (request, reply) => {
    const authError = authorized(request);
    if (authError) return reply.code(authError.status).send({ error: authError.message });
    const sessionId =
      typeof request.query?.session_id === "string" ? request.query.session_id : undefined;
    await runner.clearSession(sessionId);
    return reply.send(sessionResponse(await runner.sessionStatus()));
  });

  app.post("/crawl", async (request, reply) => {
    const authError = authorized(request);
    if (authError) return reply.code(authError.status).send({ error: authError.message });
    const { actor, params = {} } = request.body ?? {};
    if (typeof actor !== "string" || typeof params !== "object" || Array.isArray(params)) {
      return reply.code(422).send({ error: "actor and params are required" });
    }
    try {
      await runner.assertReadySession();
      return reply.code(202).send(response(await service.start(actor, params)));
    } catch (error) {
      return reply.code(422).send({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/status/:jobId", async (request, reply) => {
    const authError = authorized(request);
    if (authError) return reply.code(authError.status).send({ error: authError.message });
    try {
      const { job, result } = await service.get(request.params.jobId);
      return reply.send(response(job, result));
    } catch (error) {
      if (error instanceof JobNotFoundError) {
        return reply.code(404).send({ error: "Job not found" });
      }
      throw error;
    }
  });

  app.post("/cancel/:jobId", async (request, reply) => {
    const authError = authorized(request);
    if (authError) return reply.code(authError.status).send({ error: authError.message });
    try {
      return reply.send(response(await service.cancel(request.params.jobId)));
    } catch (error) {
      if (error instanceof JobNotFoundError) {
        return reply.code(404).send({ error: "Job not found" });
      }
      throw error;
    }
  });
}
