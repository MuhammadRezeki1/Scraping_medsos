import { config } from "./config.js";
import { logWorker, startJobWorker } from "./worker-lib.js";

logWorker(startJobWorker(config.queues.heavy, "facebook-heavy-worker"), "facebook-heavy-worker");
