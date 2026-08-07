import "reflect-metadata";
import { timingSafeEqual } from "node:crypto";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import type { NextFunction, Request, Response } from "express";
import { EngineModule } from "./engine.module";
import { EngineExceptionFilter } from "./presentation/http/engine-exception.filter";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(EngineModule);
  const internalKey = process.env.ENGINE_ORCHESTRATOR_INTERNAL_KEY?.trim() ?? "";
  if (process.env.NODE_ENV === "production" && !internalKey) {
    throw new Error("ENGINE_ORCHESTRATOR_INTERNAL_KEY is required in production");
  }
  app.use((request: Request, response: Response, next: NextFunction) => {
    const supplied = request.header("X-SIOS-Internal-Key") ?? "";
    const expectedBuffer = Buffer.from(internalKey);
    const suppliedBuffer = Buffer.from(supplied);
    if (
      !internalKey ||
      expectedBuffer.length !== suppliedBuffer.length ||
      !timingSafeEqual(expectedBuffer, suppliedBuffer)
    ) {
      response.status(401).json({
        statusCode: 401,
        message: "Internal service authentication is required",
      });
      return;
    }
    next();
  });
  app.setGlobalPrefix("api/v1");
  app.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  app.useGlobalFilters(new EngineExceptionFilter());

  if (process.env.API_DOCS_ENABLED === "true") {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("SIOS Engine Orchestrator")
      .setDescription("Canonical API boundary for independent collection engines")
      .setVersion("0.1.0")
      .build();
    SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, swaggerConfig));
  }

  await app.listen(
    Number(process.env.ENGINE_ORCHESTRATOR_PORT ?? process.env.PORT ?? 3320),
    process.env.ENGINE_ORCHESTRATOR_HOST ?? "127.0.0.1",
  );
}

void bootstrap();
