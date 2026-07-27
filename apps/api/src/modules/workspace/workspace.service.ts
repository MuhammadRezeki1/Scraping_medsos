import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { AuthenticatedUser } from "../../common/types/request-context";
import { AuditService } from "../audit/audit.service";
import type {
  CreateWorkspaceDto,
  InviteWorkspaceMemberDto,
  UpdateWorkspaceDto,
} from "./dto/workspace.dto";
import { WorkspaceRepository } from "./workspace.repository";

@Injectable()
export class WorkspaceService {
  constructor(
    private readonly repository: WorkspaceRepository,
    private readonly audit: AuditService,
  ) {}

  list(userId: string) {
    return this.repository.listForUser(userId);
  }

  async detail(user: AuthenticatedUser, id: string) {
    this.assertMembership(user, id);
    const workspace = await this.repository.findById(id);
    if (!workspace) throw new NotFoundException("Workspace not found");
    return workspace;
  }

  async create(
    currentWorkspaceId: string,
    user: AuthenticatedUser,
    input: CreateWorkspaceDto,
  ) {
    if (await this.repository.findById(input.id)) {
      throw new ConflictException("Workspace ID already exists");
    }
    const role = await this.repository.roleByName(user.role);
    if (!role) throw new NotFoundException("Current role not found");
    const workspace = await this.repository.create({
      workspace: {
        id: input.id,
        name: input.name,
        organization: input.organization,
        ...(input.plan ? { plan: input.plan } : {}),
      },
      userId: user.id,
      roleId: role.id,
    });
    await this.record(
      currentWorkspaceId,
      user.id,
      "workspace.create",
      workspace.id,
    );
    return workspace;
  }

  async update(
    workspaceId: string,
    userId: string,
    id: string,
    input: UpdateWorkspaceDto,
  ) {
    if (workspaceId !== id) {
      throw new ForbiddenException("Workspace context does not match resource");
    }
    const workspace = await this.repository.update(id, {
      ...(input.name ? { name: input.name } : {}),
      ...(input.organization ? { organization: input.organization } : {}),
      ...(input.plan ? { plan: input.plan } : {}),
    });
    await this.record(workspaceId, userId, "workspace.update", id);
    return workspace;
  }

  async archive(workspaceId: string, userId: string, id: string) {
    if (workspaceId !== id) {
      throw new ForbiddenException("Workspace context does not match resource");
    }
    const workspace = await this.repository.archive(id);
    await this.record(workspaceId, userId, "workspace.archive", id);
    return workspace;
  }

  async invite(
    workspaceId: string,
    userId: string,
    id: string,
    input: InviteWorkspaceMemberDto,
  ) {
    if (workspaceId !== id) {
      throw new ForbiddenException("Workspace context does not match resource");
    }
    const [member, role] = await Promise.all([
      this.repository.userByEmail(input.email.toLowerCase()),
      this.repository.roleByName(input.role),
    ]);
    if (!member) throw new NotFoundException("User must exist before invitation");
    if (!role) throw new NotFoundException("Role not found");
    const membership = await this.repository.addMember(id, member.id, role.id);
    await this.record(workspaceId, userId, "workspace.member.add", member.id);
    return membership;
  }

  async removeMember(
    workspaceId: string,
    actorId: string,
    id: string,
    memberId: string,
  ) {
    if (workspaceId !== id) {
      throw new ForbiddenException("Workspace context does not match resource");
    }
    if (actorId === memberId) {
      throw new ConflictException("You cannot remove your own active membership");
    }
    const membership = await this.repository.removeMember(id, memberId);
    await this.record(workspaceId, actorId, "workspace.member.remove", memberId);
    return membership;
  }

  members(workspaceId: string, id: string) {
    if (workspaceId !== id) {
      throw new ForbiddenException("Workspace context does not match resource");
    }
    return this.repository.members(id);
  }

  private assertMembership(user: AuthenticatedUser, workspaceId: string) {
    if (!user.workspaceIds.includes(workspaceId)) {
      throw new ForbiddenException("Workspace is not assigned to this user");
    }
  }

  private record(
    workspaceId: string,
    userId: string,
    action: string,
    resourceId: string,
  ) {
    return this.audit.record({
      workspaceId,
      userId,
      action,
      resource: "workspace",
      resourceId,
    });
  }
}
