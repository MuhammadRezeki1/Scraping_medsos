import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
} from "@nestjs/common";
import { ApiHeader, ApiTags } from "@nestjs/swagger";
import { Public } from "../../common/decorators/public.decorator";
import { ExternalActorCrawlDto } from "./dto/engine.dto";
import { EngineAccessService } from "./engine-access.service";
import { EngineService } from "./engine.service";

@ApiTags("engine-access")
@Public()
@Controller("engine-access")
@ApiHeader({ name: "X-SIOS-Client-ID", required: true })
@ApiHeader({ name: "X-SIOS-API-Key", required: true })
export class EngineAccessController {
  constructor(
    private readonly access: EngineAccessService,
    private readonly engines: EngineService,
  ) {}

  @Post(":platform/actors/:actorId/run")
  async run(
    @Param("platform") platform: string,
    @Param("actorId") actorId: string,
    @Headers("x-sios-client-id") clientId: string | undefined,
    @Headers("x-sios-api-key") apiKey: string | undefined,
    @Body() input: ExternalActorCrawlDto,
  ) {
    const credential = await this.access.authorize(
      clientId,
      apiKey,
      platform,
      actorId,
      "execute",
    );
    return this.engines.crawl(
      credential.workspaceId,
      credential.createdBy,
      platform,
      {
        investigationId: input.investigationId,
        actor: actorId,
        mode: input.mode ?? "async",
        params: input.params,
        ...(input.priority ? { priority: input.priority } : {}),
      },
    );
  }

  @Get(":platform/actors/:actorId/jobs/:jobId")
  async status(
    @Param("platform") platform: string,
    @Param("actorId") actorId: string,
    @Param("jobId") jobId: string,
    @Headers("x-sios-client-id") clientId: string | undefined,
    @Headers("x-sios-api-key") apiKey: string | undefined,
  ) {
    const credential = await this.access.authorize(
      clientId,
      apiKey,
      platform,
      actorId,
      "status",
    );
    return this.engines.status(
      credential.workspaceId,
      platform,
      jobId,
      actorId,
    );
  }

  @Get(":platform/actors/:actorId/jobs/:jobId/result")
  async result(
    @Param("platform") platform: string,
    @Param("actorId") actorId: string,
    @Param("jobId") jobId: string,
    @Headers("x-sios-client-id") clientId: string | undefined,
    @Headers("x-sios-api-key") apiKey: string | undefined,
  ) {
    const credential = await this.access.authorize(
      clientId,
      apiKey,
      platform,
      actorId,
      "result",
    );
    return this.engines.result(
      credential.workspaceId,
      platform,
      jobId,
      actorId,
    );
  }

  @Post(":platform/actors/:actorId/jobs/:jobId/cancel")
  async cancel(
    @Param("platform") platform: string,
    @Param("actorId") actorId: string,
    @Param("jobId") jobId: string,
    @Headers("x-sios-client-id") clientId: string | undefined,
    @Headers("x-sios-api-key") apiKey: string | undefined,
  ) {
    const credential = await this.access.authorize(
      clientId,
      apiKey,
      platform,
      actorId,
      "cancel",
    );
    return this.engines.cancel(
      credential.workspaceId,
      credential.createdBy,
      platform,
      jobId,
      actorId,
    );
  }
}
