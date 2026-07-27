import type { ExecutionContext } from "@nestjs/common";
import { ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { WorkspaceGuard } from "../src/common/guards/workspace.guard";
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

function reflector(): Reflector {
  return {
    getAllAndOverride: jest.fn().mockReturnValue(false),
  } as unknown as Reflector;
}

describe("WorkspaceGuard", () => {
  it("sets an assigned workspace on the request", () => {
    const request = {
      headers: { "x-workspace-id": "workspace-a" },
      query: {},
      body: {},
      user: {
        id: "user-1",
        name: "User",
        email: "user@sios.local",
        role: "Operator",
        permissions: ["dashboard.view"],
        workspaceIds: ["workspace-a"],
        defaultWorkspaceId: "workspace-a",
      },
    } as Partial<RequestContext>;

    expect(new WorkspaceGuard(reflector()).canActivate(context(request))).toBe(true);
    expect(request.workspaceId).toBe("workspace-a");
  });

  it("rejects cross-workspace access", () => {
    const request = {
      headers: { "x-workspace-id": "workspace-b" },
      query: {},
      body: {},
      user: {
        id: "user-1",
        name: "User",
        email: "user@sios.local",
        role: "Operator",
        permissions: ["dashboard.view"],
        workspaceIds: ["workspace-a"],
        defaultWorkspaceId: "workspace-a",
      },
    } as Partial<RequestContext>;

    expect(() => new WorkspaceGuard(reflector()).canActivate(context(request))).toThrow(
      ForbiddenException,
    );
  });
});
