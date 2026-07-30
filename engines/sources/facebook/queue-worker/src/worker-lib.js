import { Worker } from "bullmq";
import IORedis from "ioredis";
import { config, connection, internalHeaders } from "./config.js";

export function startJobWorker(queueName, label) {
  const redis = new IORedis(config.redisUrl, connection);
  return new Worker(
    queueName,
    async (job) => {
      const jobUid = job.data?.job_uid;
      if (!jobUid) throw new Error("job_uid is required");
      const response = await fetch(`${config.engineBaseUrl}/api/v1/internal/facebook/jobs/${jobUid}/execute`, {
        method: "POST",
        headers: { ...internalHeaders, "X-Facebook-Worker-Id": `${label}-${process.pid}` },
        body: JSON.stringify({ queue_name: queueName })
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(`engine execute failed ${response.status}: ${text}`);
      }
      return response.json();
    },
    { connection: redis, concurrency: Number(process.env.FACEBOOK_WORKER_CONCURRENCY || 1) }
  );
}

export function startWebhookWorker(queueName) {
  const redis = new IORedis(config.redisUrl, connection);
  return new Worker(
    queueName,
    async (job) => {
      const deliveryUid = job.data?.delivery_uid;
      if (!deliveryUid) throw new Error("delivery_uid is required");
      const response = await fetch(`${config.engineBaseUrl}/api/v1/internal/facebook/webhook-deliveries/${deliveryUid}/deliver`, {
        method: "POST",
        headers: internalHeaders,
        body: JSON.stringify({})
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(`webhook delivery failed ${response.status}: ${text}`);
      }
      return response.json();
    },
    { connection: redis, concurrency: Number(process.env.FACEBOOK_WEBHOOK_WORKER_CONCURRENCY || 2) }
  );
}

export function logWorker(worker, label) {
  worker.on("completed", (job) => console.log(`${label} completed ${job.id}`));
  worker.on("failed", (job, err) => console.error(`${label} failed ${job?.id}: ${err.message}`));
  console.log(`${label} listening`);
}
