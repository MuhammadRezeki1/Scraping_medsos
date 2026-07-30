import { config } from "./config.js";
import { logWorker, startJobWorker } from "./worker-lib.js";

logWorker(startJobWorker(config.queues.public, "facebook-public-worker"), "facebook-public-worker");
