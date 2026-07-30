import express from "express";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { config, connection } from "./config.js";

const app = express();
const redis = new IORedis(config.redisUrl, connection);
const queues = new Map();
const allowedQueues = new Set(Object.values(config.queues));

app.use(express.json({ limit: "1mb" }));

function queueFor(name) {
  if (!allowedQueues.has(name)) {
    const allowed = Array.from(allowedQueues).join(", ");
    const err = new Error(`Unknown queue '${name}'. Allowed queues: ${allowed}`);
    err.status = 400;
    throw err;
  }
  if (!queues.has(name)) {
    queues.set(name, new Queue(name, { connection: redis }));
  }
  return queues.get(name);
}

app.get("/health", async (_req, res) => {
  await redis.ping();
  res.json({ success: true, ok: true, message: "healthy", data: { service: "facebook-bullmq-producer", queues: config.queues } });
});

app.get("/queues/status", async (_req, res, next) => {
  try {
    const data = {};
    for (const queueName of allowedQueues) {
      const queue = queueFor(queueName);
      data[queueName] = await queue.getJobCounts("waiting", "active", "completed", "failed", "delayed", "paused");
    }
    res.json({ success: true, message: "Queue status", data });
  } catch (err) {
    next(err);
  }
});

app.post("/queues/:queue/jobs", async (req, res, next) => {
  try {
    const queueName = req.params.queue;
    const payload = req.body || {};
    const jobId = payload.job_uid || payload.delivery_uid;
    if (!jobId) {
      return res.status(400).json({ success: false, ok: false, message: "job_uid or delivery_uid is required", data: {} });
    }

    const queue = queueFor(queueName);
    await queue.add(queueName, payload, {
      jobId,
      removeOnComplete: 1000,
      removeOnFail: 1000,
      attempts: queueName === config.queues.webhooks ? 5 : 1,
      backoff: { type: "exponential", delay: 5000 }
    });
    res.status(202).json({ success: true, ok: true, message: "Job enqueued", data: { queue: queueName, id: jobId } });
  } catch (err) {
    next(err);
  }
});

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  res.status(status).json({ success: false, ok: false, message: err.message || "Producer error", data: {} });
});

app.listen(config.producerPort, "0.0.0.0", () => {
  console.log(`facebook-bullmq-producer listening on ${config.producerPort}`);
});
