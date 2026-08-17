import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { Logger, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import type { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { HttpExceptionFilter } from "./common/filters/http-exception.filter";
import { SerializeInterceptor } from "./common/interceptors/serialize.interceptor";
import { PrismaService } from "./database/prisma.service";

async function bootstrap(): Promise<void> {
  const logger = new Logger("Bootstrap");
  const httpLogger = new Logger("HTTP");
  const port = readPort(logger);
  await ensurePortAvailable(port, logger);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });

  app.set("trust proxy", 1);
  app.use((request: Request, response: Response, next: NextFunction) => {
    const incomingRequestId = request.header("x-request-id")?.trim();
    const requestId =
      incomingRequestId && /^[a-zA-Z0-9._-]{1,128}$/.test(incomingRequestId)
        ? incomingRequestId
        : randomUUID();
    (request as Request & { requestId?: string }).requestId = requestId;
    response.setHeader("X-Request-ID", requestId);
    response.setHeader("Cache-Control", "no-store");
    const startedAt = process.hrtime.bigint();
    response.once("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      httpLogger.log(
        JSON.stringify({
          event: "http_request",
          requestId,
          method: request.method,
          path: request.path,
          statusCode: response.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
        }),
      );
    });
    next();
  });
  const requestBodyLimit = process.env.REQUEST_BODY_LIMIT ?? "5mb";
  app.useBodyParser("json", { limit: requestBodyLimit });
  app.useBodyParser("urlencoded", { limit: requestBodyLimit, extended: true });
  app.setGlobalPrefix("api/v1");
  app.use(helmet());
  app.enableCors({
    origin: allowedOrigins(),
    credentials: false,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Authorization",
      "Content-Type",
      "X-Workspace-ID",
      "X-SIOS-Client-ID",
      "X-SIOS-API-Key",
    ],
    maxAge: 600,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new SerializeInterceptor());

  if (process.env.API_DOCS_ENABLED === "true") {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("SIOS Core API")
      .setDescription("Workspace-isolated API for the SIOS enterprise intelligence platform")
      .setVersion("0.1.0")
      .addBearerAuth()
      .addApiKey({ type: "apiKey", name: "x-workspace-id", in: "header" }, "workspace")
      .build();
    SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, swaggerConfig));
  }

  await app.get(PrismaService).enableShutdownHooks(app);
  try {
    const host = process.env.API_HOST ?? "127.0.0.1";
    await app.listen(port, host);
    logger.log(`SIOS Core API is running on http://${host}:${port}/api/v1`);
  } catch (error) {
    if (isPortInUseError(error)) {
      logger.error(
        `Port ${port} is already in use. Run "pnpm dev:api:port" to inspect it, ` +
          `"pnpm dev:api:stop" to stop a local SIOS API process, or start this API with another PORT.`,
      );
      await app.close();
      process.exit(1);
    }

    throw error;
  }
}

void bootstrap();

function allowedOrigins(): string[] {
  const configured = process.env.WEB_ORIGIN ?? "http://127.0.0.1:3000";
  const origins = configured
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (origins.some((origin) => origin === "*" || !/^https?:\/\/[^/]+(?::\d+)?$/.test(origin))) {
    throw new Error(
      "WEB_ORIGIN must contain explicit HTTP(S) origins; wildcards and paths are not allowed",
    );
  }

  return origins;
}

function isPortInUseError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "code" in error && error.code === "EADDRINUSE"
  );
}

function readPort(logger: Logger): number {
  const rawPort = process.env.PORT ?? "3100";
  const port = Number(rawPort);

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    logger.error(`Invalid PORT "${rawPort}". Use a number between 1 and 65535.`);
    process.exit(1);
  }

  return port;
}

async function ensurePortAvailable(port: number, logger: Logger): Promise<void> {
  await new Promise<void>((resolve) => {
    const probe = createServer();

    probe.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        logger.error(
          `Port ${port} is already in use. Run "pnpm dev:api:port" to inspect it, ` +
            `"pnpm dev:api:stop" to stop a local SIOS API process, or start this API with another PORT.`,
        );
        process.exit(1);
      }

      logger.error(`Unable to check port ${port}: ${error.message}`);
      process.exit(1);
    });

    probe.once("listening", () => {
      probe.close(() => resolve());
    });

    probe.listen(port);
  });
}
