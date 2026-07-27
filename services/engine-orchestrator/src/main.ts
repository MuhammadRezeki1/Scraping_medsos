import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { EngineModule } from "./engine.module";
import { EngineExceptionFilter } from "./presentation/http/engine-exception.filter";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(EngineModule);
  app.setGlobalPrefix("api/v1");
  app.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  app.useGlobalFilters(new EngineExceptionFilter());

  const swaggerConfig = new DocumentBuilder()
    .setTitle("SIOS Engine Orchestrator")
    .setDescription("Canonical API boundary for independent collection engines")
    .setVersion("0.1.0")
    .build();
  SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, swaggerConfig));

  await app.listen(Number(process.env.PORT ?? 3200));
}

void bootstrap();
