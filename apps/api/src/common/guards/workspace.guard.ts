import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator";
import { WORKSPACE_OPTIONAL_KEY } from "../decorators/workspace-optional.decorator";
import type { RequestContext } from "../types/request-context";

@Injectable()
export class WorkspaceGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const target = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, target)) return true;
    if (this.reflector.getAllAndOverride<boolean>(WORKSPACE_OPTIONAL_KEY, target)) return true;

    const request = context.switchToHttp().getRequest<RequestContext>();
    const header = request.headers["x-workspace-id"];
    const body = request.body as { workspaceId?: unknown } | undefined;
    const requested =
      (typeof header === "string" ? header : undefined) ??
      (typeof request.query.workspaceId === "string" ? request.query.workspaceId : undefined) ??
      (typeof body?.workspaceId === "string" ? body.workspaceId : undefined) ??
      request.user.defaultWorkspaceId;

    if (!requested) throw new BadRequestException("A workspace context is required");
    if (!request.user.workspaceIds.includes(requested)) {
      throw new ForbiddenException("The requested workspace is not assigned to this user");
    }

    const membership = request.user.memberships?.find(
      ({ workspaceId }) => workspaceId === requested,
    );
    if (request.user.memberships && !membership) {
      throw new ForbiddenException("The requested workspace membership is invalid");
    }
    if (membership) {
      request.user.role = membership.role;
      request.user.permissions = membership.permissions;
    }
    request.workspaceId = requested;
    return true;
  }
}
