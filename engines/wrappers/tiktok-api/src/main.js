import { createApp } from "./app.js";

const app = await createApp();

try {
  await app.listen({
    host: process.env.ENGINE_HOST ?? "127.0.0.1",
    port: Number(process.env.PORT ?? 8601),
  });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}
