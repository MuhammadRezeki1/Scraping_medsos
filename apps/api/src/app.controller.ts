import { Controller, Get } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "./common/decorators/public.decorator";

@ApiTags("health")
@Controller()
export class AppController {
  @Public()
  @Get("health")
  @ApiOperation({ summary: "Check the SIOS Core API health" })
  health() {
    return {
      status: "healthy",
      service: "sios-core-api",
      checkedAt: new Date().toISOString(),
    };
  }
}
