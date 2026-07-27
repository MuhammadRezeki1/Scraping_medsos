import {
  type ExecutionContext,
  ForbiddenException,
} from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import { PermissionGuard } from "./permission.guard";
import { WorkspaceGuard } from "./workspace.guard";

function contextFor(request: Record<string, unknown>): ExecutionContext {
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

describe("workspace and permission guards", () => {
  it("rejects a workspace not assigned to the authenticated user", () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const guard = new WorkspaceGuard(reflector);
    const context = contextFor({
      headers: { "x-workspace-id": "workspace-b" },
      query: {},
      body: {},
      user: {
        workspaceIds: ["workspace-a"],
        defaultWorkspaceId: "workspace-a",
        permissions: ["investigation.view"],
      },
    });

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it("uses permissions from the selected workspace membership", () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const request = {
      headers: { "x-workspace-id": "workspace-b" },
      query: {},
      body: {},
      user: {
        role: "Viewer",
        workspaceIds: ["workspace-a", "workspace-b"],
        defaultWorkspaceId: "workspace-a",
        permissions: ["investigation.view.completed"],
        memberships: [
          {
            workspaceId: "workspace-b",
            role: "Operator",
            permissions: ["investigation.execute"],
          },
        ],
      },
    };

    expect(new WorkspaceGuard(reflector).canActivate(contextFor(request))).toBe(true);
    expect(request.user.role).toBe("Operator");
    expect(request.user.permissions).toEqual(["investigation.execute"]);
  });

  it("denies an action when no required permission is present", () => {
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValueOnce(false)
        .mockReturnValueOnce(["engine.integration.manage"]),
    } as unknown as Reflector;
    const guard = new PermissionGuard(reflector);
    const context = contextFor({
      user: { permissions: ["engine.health.view"] },
    });

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });
});
