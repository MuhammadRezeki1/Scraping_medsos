import { config } from "./config.js";
import { logWorker, startWebhookWorker } from "./worker-lib.js";

logWorker(startWebhookWorker(config.queues.webhooks), "facebook-webhook-worker");
