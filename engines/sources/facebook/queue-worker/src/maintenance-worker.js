import { QueueEvents } from "bullmq";
import IORedis from "ioredis";
import { config, connection, internalHeaders } from "./config.js";

const redis = new IORedis(config.redisUrl, connection);
const queueEvents = Object.values(config.queues).map((queueName) => new QueueEvents(queueName, { connection: redis }));

for (const events of queueEvents) {
  events.on("waiting", ({ jobId }) => console.log(`waiting ${events.name} ${jobId}`));
  events.on("failed", ({ jobId, failedReason }) => console.error(`failed ${events.name} ${jobId}: ${failedReason}`));
}

async function maintenanceTick() {
  try {
    const response = await fetch(`${config.engineBaseUrl}/api/v1/internal/facebook/maintenance/tick`, {
      method: "POST",
      headers: internalHeaders,
      body: JSON.stringify({ worker: `facebook-maintenance-worker-${process.pid}` })
    });
    const text = await response.text();
    if (!response.ok) {
      console.error(`maintenance tick failed ${response.status}: ${text}`);
      return;
    }
    console.log(`maintenance tick ok: ${text}`);
  } catch (err) {
    console.error(`maintenance tick error: ${err.message}`);
  }
}

const intervalMs = Number(process.env.FACEBOOK_MAINTENANCE_TICK_SECONDS || 60) * 1000;
setInterval(maintenanceTick, intervalMs);
void maintenanceTick();

console.log("facebook-maintenance-worker listening for queue events and maintenance ticks");
