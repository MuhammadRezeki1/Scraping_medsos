import { UserRole } from "../types/auth.types";

export type ModuleName =
  | "dashboard"
  | "investigations"
  | "runtime"
  | "browser"
  | "engines"
  | "reports"
  | "schedulers"
  | "adaptive-reliability"
  | "ipoleksosbudhankam"
  | "dataset-center"
  | "analysis-workflow"
  | "issue-monitoring"
  | "monitoring"
  | "alerts"
  | "workspaces"
  | "access-control"
  | "engine-sessions"
  | "ai-routing"
  | "system-workload"
  | "settings";

export type AccessLevel =
  | "manage"
  | "execute"
  | "analyze"
  | "draft"
  | "create"
  | "use"
  | "monitor"
  | "audit"
  | "view"
  | "limited"
  | "personal"
  | "profile"
  | "none";

export interface RoleModulePermission {
  accessLevel: AccessLevel;
  canAccess: boolean;
  allowedActions: string[];
}

const ROLE_FEATURE_MATRIX: Record<UserRole, Partial<Record<ModuleName, RoleModulePermission>>> = {
  Owner: {
    dashboard: {
      accessLevel: "view",
      canAccess: true,
      allowedActions: ["dashboard.view", "report.executive.view", "system.health.view"],
    },
    investigations: {
      accessLevel: "view",
      canAccess: true,
      allowedActions: ["investigation.view", "investigation.summary.view"],
    },
    runtime: { accessLevel: "view", canAccess: true, allowedActions: ["runtime.view"] },
    browser: { accessLevel: "view", canAccess: true, allowedActions: ["browser.view"] },
    engines: { accessLevel: "view", canAccess: true, allowedActions: ["engine.view"] },
    reports: {
      accessLevel: "view",
      canAccess: true,
      allowedActions: ["report.view", "report.export"],
    },
    settings: {
      accessLevel: "limited",
      canAccess: true,
      allowedActions: ["settings.organization.view"],
    },
  },
  Administrator: {
    "issue-monitoring": { accessLevel: "none", canAccess: false, allowedActions: [] },
    dashboard: {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: ["dashboard.view", "system.monitor", "system.health.view"],
    },
    investigations: {
      accessLevel: "audit",
      canAccess: true,
      allowedActions: [
        "investigation.view",
        "investigation.audit",
        "policy.manage",
        "investigation.status.view",
      ],
    },
    runtime: {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: [
        "runtime.view",
        "runtime.start",
        "runtime.stop",
        "runtime.restart",
        "runtime.configure",
      ],
    },
    browser: {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: [
        "browser.view",
        "browser.manage",
        "browser.audit",
        "browser.session.create",
        "browser.restart",
        "browser.release",
      ],
    },
    engines: {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: [
        "engine.view",
        "engine.execute",
        "engine.enable",
        "engine.disable",
        "engine.configure",
        "engine.integration.manage",
        "engine.credential.create",
        "engine.credential.revoke",
        "engine.access.manage",
        "engine.health.view",
        "engine.result.read",
      ],
    },
    "engine-sessions": {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: ["engine.integration.manage"],
    },
    "ai-routing": {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: ["system.manage", "settings.full"],
    },
    "system-workload": {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: ["system.manage", "system.monitor"],
    },
    reports: {
      accessLevel: "audit",
      canAccess: true,
      allowedActions: [
        "report.view",
        "report.create",
        "report.generate",
        "report.comments.enrich",
        "report.intelligence.generate",
        "report.audit",
        "report.export",
      ],
    },
    schedulers: {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: [
        "scheduler.read",
        "scheduler.create",
        "scheduler.update",
        "scheduler.delete",
        "scheduler.run",
        "scheduler.pause",
        "scheduler.resume",
        "scheduler.manage",
      ],
    },
    "adaptive-reliability": {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: ["scheduler.read", "system.monitor", "engine.health.view"],
    },
    ipoleksosbudhankam: {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: ["monitoring.read", "scheduler.read", "report.export"],
    },
    monitoring: {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: ["monitoring.read", "system.monitor"],
    },
    settings: {
      accessLevel: "manage",
      canAccess: true,
      allowedActions: [
        "settings.full",
        "user.manage",
        "role.manage",
        "system.manage",
        "integration.manage",
        "engine.integration.manage",
      ],
    },
  },
  Operator: {
    dashboard: {
      accessLevel: "execute",
      canAccess: true,
      allowedActions: ["dashboard.view", "operational.control"],
    },
    investigations: {
      accessLevel: "execute",
      canAccess: true,
      allowedActions: [
        "investigation.view",
        "investigation.create",
        "investigation.edit",
        "investigation.run",
        "investigation.pause",
        "investigation.stop",
      ],
    },
    runtime: {
      accessLevel: "monitor",
      canAccess: true,
      allowedActions: ["runtime.view", "runtime.restart.own"],
    },
    browser: {
      accessLevel: "use",
      canAccess: true,
      allowedActions: ["browser.view", "browser.session.create", "browser.use"],
    },
    engines: {
      accessLevel: "use",
      canAccess: true,
      allowedActions: ["engine.view", "engine.execute", "engine.select", "engine.result.read"],
    },
    reports: {
      accessLevel: "draft",
      canAccess: true,
      allowedActions: ["report.view", "report.draft.create"],
    },
    schedulers: {
      accessLevel: "execute",
      canAccess: true,
      allowedActions: [
        "scheduler.read",
        "scheduler.create",
        "scheduler.update",
        "scheduler.delete",
        "scheduler.run",
        "scheduler.pause",
        "scheduler.resume",
      ],
    },
    ipoleksosbudhankam: {
      accessLevel: "execute",
      canAccess: true,
      allowedActions: ["monitoring.read", "scheduler.read", "report.export"],
    },
    monitoring: {
      accessLevel: "monitor",
      canAccess: true,
      allowedActions: ["monitoring.read"],
    },
    settings: { accessLevel: "personal", canAccess: true, allowedActions: ["settings.personal"] },
  },
  Analyst: {
    "issue-monitoring": { accessLevel: "none", canAccess: false, allowedActions: [] },
    dashboard: {
      accessLevel: "analyze",
      canAccess: true,
      allowedActions: ["dashboard.view", "analysis.workspace"],
    },
    investigations: {
      accessLevel: "execute",
      canAccess: true,
      allowedActions: [
        "investigation.view",
        "investigation.create",
        "investigation.edit",
        "investigation.run",
        "investigation.analyze",
        "data.export",
      ],
    },
    runtime: { accessLevel: "view", canAccess: true, allowedActions: ["runtime.view"] },
    browser: { accessLevel: "none", canAccess: false, allowedActions: [] },
    engines: { accessLevel: "none", canAccess: false, allowedActions: [] },
    reports: {
      accessLevel: "create",
      canAccess: true,
      allowedActions: [
        "report.view",
        "report.create",
        "report.edit",
        "report.publish",
        "report.export",
        "engine.execute",
        "engine.select",
        "engine.result.read",
        "ai.result.view",
        "report.comments.enrich",
        "report.intelligence.generate",
      ],
    },
    schedulers: {
      accessLevel: "execute",
      canAccess: true,
      allowedActions: [
        "scheduler.read",
        "scheduler.create",
        "scheduler.update",
        "scheduler.delete",
        "scheduler.run",
        "scheduler.pause",
        "scheduler.resume",
      ],
    },
    ipoleksosbudhankam: {
      accessLevel: "analyze",
      canAccess: true,
      allowedActions: ["monitoring.read", "scheduler.read", "report.export"],
    },
    monitoring: {
      accessLevel: "analyze",
      canAccess: true,
      allowedActions: ["monitoring.read"],
    },
    settings: { accessLevel: "personal", canAccess: true, allowedActions: ["settings.personal"] },
  },
  Viewer: {
    dashboard: { accessLevel: "view", canAccess: true, allowedActions: ["dashboard.view"] },
    investigations: {
      accessLevel: "view",
      canAccess: true,
      allowedActions: ["investigation.view.completed"],
    },
    runtime: { accessLevel: "none", canAccess: false, allowedActions: [] },
    browser: { accessLevel: "none", canAccess: false, allowedActions: [] },
    engines: { accessLevel: "none", canAccess: false, allowedActions: [] },
    reports: { accessLevel: "view", canAccess: true, allowedActions: ["report.view.approved"] },
    monitoring: {
      accessLevel: "view",
      canAccess: true,
      allowedActions: ["monitoring.read"],
    },
    settings: { accessLevel: "profile", canAccess: true, allowedActions: ["profile.view"] },
  },
};

const MODULE_PERMISSIONS: Record<ModuleName, string[]> = {
  dashboard: ["dashboard.view"],
  investigations: [
    "investigation.read",
    "investigation.view",
    "investigation.read.completed",
    "investigation.view.completed",
  ],
  runtime: ["runtime.read", "runtime.view"],
  browser: ["browser.read", "browser.view"],
  engines: ["engine.read", "engine.view"],
  reports: ["report.read", "report.view", "report.read.approved", "report.view.approved"],
  schedulers: ["scheduler.read"],
  "adaptive-reliability": ["scheduler.read", "system.monitor", "engine.health.view"],
  ipoleksosbudhankam: ["monitoring.read", "system.monitor"],
  monitoring: ["monitoring.read", "system.monitor"],
  alerts: ["alert.read"],
  workspaces: ["workspace.read", "workspace.manage"],
  "access-control": ["role.manage", "permission.manage"],
  "engine-sessions": ["engine.integration.manage"],
  "ai-routing": ["system.manage", "settings.full"],
  "system-workload": ["system.manage"],
  "dataset-center": ["monitoring.read", "system.monitor"],
  "analysis-workflow": ["monitoring.read", "report.view", "report.create"],
  "issue-monitoring": ["monitoring.read", "report.view", "report.create"],
  settings: ["settings.full", "settings.personal", "settings.organization.view", "profile.view"],
};

class PermissionService {
  getModulePermission(role: UserRole | null, module: ModuleName): RoleModulePermission {
    if (!role) {
      return { accessLevel: "none", canAccess: false, allowedActions: [] };
    }
    const alias =
      module === "dataset-center" || module === "analysis-workflow" || module === "issue-monitoring"
        ? "monitoring"
        : module;
    return (
      ROLE_FEATURE_MATRIX[role]?.[module] ??
      ROLE_FEATURE_MATRIX[role]?.[alias] ?? {
        accessLevel: "none",
        canAccess: false,
        allowedActions: [],
      }
    );
  }

  canAccessModule(
    role: UserRole | null,
    module: ModuleName,
    profilePermissions?: string[],
  ): boolean {
    const alias =
      module === "dataset-center" || module === "analysis-workflow" || module === "issue-monitoring"
        ? "monitoring"
        : module;
    const configuredPermission = role
      ? (ROLE_FEATURE_MATRIX[role]?.[module] ?? ROLE_FEATURE_MATRIX[role]?.[alias])
      : undefined;
    if (configuredPermission?.canAccess === false) return false;
    if (profilePermissions) {
      return (
        profilePermissions.includes("*") ||
        MODULE_PERMISSIONS[module].some((permission) => profilePermissions.includes(permission))
      );
    }
    return this.getModulePermission(role, module).canAccess;
  }

  hasActionPermission(role: UserRole | null, action: string): boolean {
    if (!role) return false;
    const roleMatrix = ROLE_FEATURE_MATRIX[role];
    if (!roleMatrix) return false;

    return Object.values(roleMatrix).some((modulePermission) =>
      modulePermission.allowedActions.includes(action),
    );
  }

  hasEffectivePermission(
    role: UserRole | null,
    profilePermissions: string[] | undefined,
    action: string,
  ): boolean {
    if (profilePermissions) {
      return profilePermissions.includes("*") || profilePermissions.includes(action);
    }
    return this.hasActionPermission(role, action);
  }

  getAllowedActions(role: UserRole | null): string[] {
    if (!role) return [];
    const roleMatrix = ROLE_FEATURE_MATRIX[role];
    if (!roleMatrix) return [];
    return Object.values(roleMatrix).flatMap((modulePermission) => modulePermission.allowedActions);
  }
}

export const permissionService = new PermissionService();
