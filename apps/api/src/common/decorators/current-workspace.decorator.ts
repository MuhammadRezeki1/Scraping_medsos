import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { RequestContext } from "../types/request-context";

export const CurrentWorkspace = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<RequestContext>().workspaceId,
);
