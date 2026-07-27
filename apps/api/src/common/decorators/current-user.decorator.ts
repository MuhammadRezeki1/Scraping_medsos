import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { RequestContext } from "../types/request-context";

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<RequestContext>().user,
);
