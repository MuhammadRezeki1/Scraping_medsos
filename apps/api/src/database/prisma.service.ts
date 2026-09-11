import { INestApplication, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { databaseUrlWithPoolSettings } from "./database-url";

const envFiles = [
  join(process.cwd(), ".env"),
  join(process.cwd(), "apps/api/.env"),
  join(__dirname, "../.env"),
  join(__dirname, "../../.env"),
];

for (const envFile of envFiles) {
  if (existsSync(envFile)) {
    loadEnv({ path: envFile, override: false, quiet: true });
  }
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const datasourceUrl = databaseUrlWithPoolSettings(process.env.DATABASE_URL);
    super(datasourceUrl ? { datasources: { db: { url: datasourceUrl } } } : {});
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async enableShutdownHooks(app: INestApplication): Promise<void> {
    process.once("beforeExit", () => {
      void app.close();
    });
  }
}
