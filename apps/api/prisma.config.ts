import { config as loadDotEnv } from "dotenv";
import { defineConfig } from "prisma/config";

loadDotEnv({ path: "../../.env" });
loadDotEnv({ path: ".env" });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "node prisma/seed.cjs",
  },
});
