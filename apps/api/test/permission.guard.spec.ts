import type { ExecutionContext } from "@nestjs/common";
import { ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PermissionGuard } from "../src/common/guards/permission.guard";
import type { RequestContext } from "../src/common/types/request-context";

function context(request: Partial<RequestContext>): ExecutionContext {
  return {
    getHandler: () => function handler() {},
    getClass: () => class TestController {},
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => undefined,
      getNext: () => undefined,
    }),
  } as unknown as ExecutionContext;
}

describe("PermissionGuard", () => {
  it("allows a request with one of the required permissions", () => {
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValueOnce(false)
        .mockReturnValueOnce(["investigation.run"]),
    } as unknown as Reflector;
    const guard = new PermissionGuard(reflector);
    const request = {
      user: { permissions: ["investigation.run"] },
    } as Partial<RequestContext>;

    expect(guard.canActivate(context(request))).toBe(true);
  });

  it("rejects a request without the required permission", () => {
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValueOnce(false)
        .mockReturnValueOnce(["system.manage"]),
    } as unknown as Reflector;
    const guard = new PermissionGuard(reflector);
    const request = {
      user: { permissions: ["dashboard.view"] },
    } as Partial<RequestContext>;

    expect(() => guard.canActivate(context(request))).toThrow(ForbiddenException);
  });
});
