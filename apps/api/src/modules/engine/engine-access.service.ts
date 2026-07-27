import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { verifyPassword } from "../../common/security/password";
import { EngineRepository } from "./engine.repository";

@Injectable()
export class EngineAccessService {
  constructor(private readonly repository: EngineRepository) {}

  async authorize(
    clientId: string | undefined,
    secret: string | undefined,
    platform: string,
    actorId: string,
    action: "execute" | "status" | "result" | "cancel",
  ) {
    if (!clientId || !secret) {
      throw new UnauthorizedException(
        "X-SIOS-Client-ID and X-SIOS-API-Key are required",
      );
    }

    const credential =
      await this.repository.findCredentialByClientId(clientId);
    if (
      !credential ||
      !credential.active ||
      credential.revokedAt ||
      (credential.expiresAt && credential.expiresAt <= new Date()) ||
      !(await verifyPassword(credential.credentialHash, secret))
    ) {
      throw new UnauthorizedException(
        "Engine integration credential is invalid or expired",
      );
    }
    if (credential.engine?.platform !== platform) {
      throw new ForbiddenException(
        "Credential is not assigned to this platform",
      );
    }

    const actorScope = `actor.execute:${platform}:${actorId}`;
    const actionScopes: Record<typeof action, string[]> = {
      execute: ["engine.execute"],
      status: ["engine.status", "engine.read", "engine.result.read"],
      result: ["engine.result.read"],
      cancel: ["engine.execute"],
    };
    const hasAction = actionScopes[action].some((scope) =>
      credential.scope.includes(scope),
    );
    if (!hasAction || !credential.scope.includes(actorScope)) {
      throw new ForbiddenException(
        `Credential does not allow ${action} for actor ${actorId}`,
      );
    }

    await this.repository.touchCredential(credential.id);
    return credential;
  }
}
