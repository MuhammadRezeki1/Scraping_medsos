import { UnauthorizedException } from "@nestjs/common";
import type { JwtService } from "@nestjs/jwt";
import { hash } from "bcryptjs";
import { AuthRepository } from "../src/modules/auth/auth.repository";
import { AuthService } from "../src/modules/auth/auth.service";

describe("AuthService", () => {
  const jwtService = {
    signAsync: jest.fn().mockResolvedValue("signed-token"),
  } as unknown as JwtService;

  it("returns a JWT session with workspace and permission context", async () => {
    const repository = {
      updatePassword: jest.fn().mockResolvedValue(undefined),
      createSession: jest.fn().mockResolvedValue({ id: "session-1" }),
      findByEmail: jest.fn().mockResolvedValue({
        id: "user-1",
        name: "Operator",
        email: "operator@sios.local",
        passwordHash: await hash("Operator@123", 4),
        avatar: null,
        active: true,
        role: {
          name: "Operator",
          permissions: [{ permission: { name: "investigation.run" } }],
        },
        workspaces: [
          {
            workspaceId: "workspace-a",
            isDefault: true,
            workspace: { id: "workspace-a", name: "Workspace A" },
            role: {
              name: "Operator",
              permissions: [{ permission: { name: "investigation.run" } }],
            },
          },
        ],
      }),
    } as unknown as AuthRepository;
    const service = new AuthService(repository, jwtService);

    const session = await service.login({
      email: "operator@sios.local",
      password: "Operator@123",
    });

    expect(session.token).toBe("signed-token");
    expect(session.user.workspaceId).toBe("workspace-a");
    expect(session.user.permissions).toContain("investigation.run");
  });

  it("returns a generic authentication error for invalid credentials", async () => {
    const repository = {
      findByEmail: jest.fn().mockResolvedValue(null),
    } as unknown as AuthRepository;
    const service = new AuthService(repository, jwtService);

    await expect(
      service.login({ email: "missing@sios.local", password: "Password@123" }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
