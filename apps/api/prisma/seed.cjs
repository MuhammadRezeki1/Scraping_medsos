/* eslint-disable @typescript-eslint/no-require-imports */
const { PrismaClient } = require("@prisma/client");
const { hash: hashSecret } = require("@node-rs/argon2");
const { randomBytes } = require("node:crypto");

const prisma = new PrismaClient();
const isProduction = process.env.NODE_ENV === "production";
const seedDemoUsers = !isProduction || process.env.SIOS_SEED_DEMO_USERS === "true";

if (isProduction && !process.env.SIOS_SEED_OWNER_PASSWORD) {
  throw new Error("SIOS_SEED_OWNER_PASSWORD is required when seeding production");
}

function seedPassword(environmentName, developmentFallback) {
  return (
    process.env[environmentName] ??
    (isProduction ? randomBytes(32).toString("base64url") : developmentFallback)
  );
}

const sharedReadPermissions = [
  "dashboard.view",
  "investigation.read",
  "investigation.view",
  "runtime.read",
  "runtime.view",
  "browser.read",
  "browser.view",
  "engine.read",
  "engine.view",
  "engine.status",
  "engine.health.view",
  "report.read",
  "report.view",
  "scheduler.read",
  "monitoring.read",
  "alert.read",
  "workspace.read",
  "profile.view",
];

const rolePermissions = {
  Owner: [
    ...sharedReadPermissions,
    "investigation.summary.view",
    "report.export",
    "report.executive.view",
    "system.health.view",
    "settings.organization.view",
    "audit.read",
    "audit.view",
  ],
  Administrator: [
    ...sharedReadPermissions,
    "workspace.manage",
    "workspace.member.manage",
    "user.manage",
    "role.manage",
    "permission.manage",
    "investigation.create",
    "investigation.update",
    "investigation.edit",
    "investigation.delete",
    "investigation.start",
    "investigation.pause",
    "investigation.resume",
    "investigation.cancel",
    "investigation.status.view",
    "investigation.audit",
    "evidence.read",
    "evidence.create",
    "evidence.delete",
    "timeline.read",
    "runtime.manage",
    "runtime.configure",
    "runtime.start",
    "runtime.stop",
    "runtime.restart",
    "browser.manage",
    "browser.register",
    "browser.update",
    "browser.delete",
    "browser.restart",
    "browser.lease",
    "browser.release",
    "browser.session.create",
    "engine.manage",
    "engine.configure",
    "engine.enable",
    "engine.disable",
    "engine.execute",
    "engine.result.read",
    "engine.integration.manage",
    "engine.credential.create",
    "engine.credential.revoke",
    "engine.access.manage",
    "report.create",
    "report.update",
    "report.edit",
    "report.delete",
    "report.generate",
    "report.comments.enrich",
    "report.intelligence.generate",
    "report.approve",
    "report.publish",
    "report.archive",
    "report.export",
    "report.audit",
    "scheduler.manage",
    "scheduler.create",
    "scheduler.update",
    "scheduler.delete",
    "scheduler.run",
    "scheduler.pause",
    "scheduler.resume",
    "monitoring.incident.manage",
    "alert.acknowledge",
    "alert.resolve",
    "alert.rule.manage",
    "settings.full",
    "settings.personal",
    "system.manage",
    "system.monitor",
    "integration.manage",
    "audit.read",
    "audit.view",
  ],
  Operator: [
    ...sharedReadPermissions,
    "operational.control",
    "investigation.create",
    "investigation.update",
    "investigation.edit",
    "investigation.start",
    "investigation.run",
    "investigation.pause",
    "investigation.resume",
    "investigation.cancel",
    "investigation.stop",
    "evidence.read",
    "timeline.read",
    "runtime.restart.own",
    "browser.lease",
    "browser.release",
    "browser.use",
    "browser.restart",
    "browser.session.create",
    "engine.execute",
    "engine.select",
    "engine.result.read",
    "report.create",
    "report.generate",
    "report.draft.create",
    "scheduler.create",
    "scheduler.update",
    "scheduler.delete",
    "scheduler.run",
    "scheduler.pause",
    "scheduler.resume",
    "alert.acknowledge",
    "alert.resolve",
    "settings.personal",
  ],
  Analyst: [
    "dashboard.view",
    "analysis.workspace",
    "investigation.read",
    "investigation.view",
    "investigation.create",
    "investigation.update",
    "investigation.edit",
    "investigation.start",
    "investigation.run",
    "investigation.analyze",
    "evidence.read",
    "timeline.read",
    "data.view",
    "data.export",
    "runtime.read",
    "runtime.view",
    "engine.execute",
    "engine.select",
    "engine.result.read",
    "ai.result.view",
    "report.read",
    "report.view",
    "report.create",
    "report.update",
    "report.edit",
    "report.generate",
    "report.comments.enrich",
    "report.intelligence.generate",
    "report.publish",
    "report.export",
    "scheduler.read",
    "scheduler.create",
    "scheduler.update",
    "scheduler.delete",
    "scheduler.run",
    "scheduler.pause",
    "scheduler.resume",
    "monitoring.read",
    "alert.read",
    "workspace.read",
    "settings.personal",
    "profile.view",
  ],
  Viewer: [
    "dashboard.view",
    "investigation.read.completed",
    "investigation.view.completed",
    "report.read.approved",
    "report.view.approved",
    "monitoring.read",
    "workspace.read",
    "profile.view",
  ],
};

const workspaces = [
  { id: "primary-intel", name: "Primary Intel Operation", organization: "SIOS" },
  { id: "cyber-hub", name: "Cyber Intelligence Hub", organization: "SIOS" },
  { id: "osint-field", name: "OSINT Field Investigation", organization: "SIOS" },
];

const users = [
  {
    id: "user-owner",
    name: "Owner User",
    email: "owner@sios.local",
    password: seedPassword("SIOS_SEED_OWNER_PASSWORD", "demosios123!"),
    active: true,
    role: "Owner",
    defaultWorkspace: "primary-intel",
    workspaces: workspaces.map(({ id }) => id),
  },
  {
    id: "user-admin",
    name: "Administrator User",
    email: "admin@sios.local",
    password: seedPassword("SIOS_SEED_ADMIN_PASSWORD", "demosios123!"),
    active: seedDemoUsers,
    role: "Administrator",
    defaultWorkspace: "primary-intel",
    workspaces: workspaces.map(({ id }) => id),
  },
  {
    id: "user-operator",
    name: "Operator User",
    email: "operator@sios.local",
    password: seedPassword("SIOS_SEED_OPERATOR_PASSWORD", "demosios123!"),
    active: seedDemoUsers,
    role: "Operator",
    defaultWorkspace: "osint-field",
    workspaces: ["osint-field"],
  },
  {
    id: "user-analyst",
    name: "Analyst User",
    email: "analyst@sios.local",
    password: seedPassword("SIOS_SEED_ANALYST_PASSWORD", "demosios123!"),
    active: seedDemoUsers,
    role: "Analyst",
    defaultWorkspace: "cyber-hub",
    workspaces: ["cyber-hub"],
  },
  {
    id: "user-viewer",
    name: "Viewer User",
    email: "viewer@sios.local",
    password: seedPassword("SIOS_SEED_VIEWER_PASSWORD", "demosios123!"),
    active: seedDemoUsers,
    role: "Viewer",
    defaultWorkspace: "primary-intel",
    workspaces: ["primary-intel"],
  },
];

const engines = [
  ["twitter", "Twitter/X Engine", "http://127.0.0.1:8001", "/health", true],
  ["instagram", "Instagram Engine", "http://127.0.0.1:8100", "/api/v1/health", true],
  ["tiktok", "TikTok Engine", "http://127.0.0.1:8601", "/health", true],
  ["news", "News Engine", "http://127.0.0.1:8700", "/health", true],
];

async function seedRoles() {
  const permissionNames = [...new Set(Object.values(rolePermissions).flat())];
  for (const name of permissionNames) {
    await prisma.permission.upsert({
      where: { name },
      update: {},
      create: { name },
    });
  }

  for (const [roleName, permissions] of Object.entries(rolePermissions)) {
    const role = await prisma.role.upsert({
      where: { name: roleName },
      update: {},
      create: { name: roleName },
    });
    const records = await prisma.permission.findMany({
      where: { name: { in: permissions } },
    });
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: records.map(({ id: permissionId }) => ({ roleId: role.id, permissionId })),
    });
  }
}

async function seedWorkspacesAndUsers() {
  for (const workspace of workspaces) {
    await prisma.workspace.upsert({
      where: { id: workspace.id },
      update: workspace,
      create: workspace,
    });
    await prisma.workspaceQuota.upsert({
      where: { workspaceId: workspace.id },
      update: {},
      create: { workspaceId: workspace.id },
    });
  }

  for (const user of users) {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: user.role } });
    const passwordHash = await hashSecret(user.password);
    await prisma.user.upsert({
      where: { email: user.email },
      update: {
        name: user.name,
        passwordHash,
        roleId: role.id,
        active: user.active,
        deletedAt: null,
      },
      create: {
        id: user.id,
        name: user.name,
        email: user.email,
        passwordHash,
        roleId: role.id,
        active: user.active,
      },
    });
    await prisma.userWorkspace.deleteMany({ where: { userId: user.id } });
    await prisma.userWorkspace.createMany({
      data: user.workspaces.map((workspaceId) => ({
        userId: user.id,
        workspaceId,
        roleId: role.id,
        isDefault: workspaceId === user.defaultWorkspace,
      })),
    });
  }
}

async function seedRegistries() {
  for (const workspace of workspaces) {
    const runtime = await prisma.runtime.upsert({
      where: {
        workspaceId_name: { workspaceId: workspace.id, name: "Default Runtime" },
      },
      update: {
        code: "runtime-default",
        status: "IDLE",
        version: "1.0.0",
        deletedAt: null,
      },
      create: {
        workspaceId: workspace.id,
        code: "runtime-default",
        name: "Default Runtime",
        status: "IDLE",
        version: "1.0.0",
        createdBy: "user-admin",
      },
    });
    await prisma.runtimeConfiguration.upsert({
      where: { runtimeId: runtime.id },
      update: { settings: { concurrency: 4, heartbeatSeconds: 30 } },
      create: {
        workspaceId: workspace.id,
        runtimeId: runtime.id,
        settings: { concurrency: 4, heartbeatSeconds: 30 },
      },
    });

    const browser = await prisma.browser.upsert({
      where: {
        workspaceId_code: { workspaceId: workspace.id, code: "browser-default" },
      },
      update: {
        runtimeId: runtime.id,
        status: "AVAILABLE",
        health: "HEALTHY",
        deletedAt: null,
      },
      create: {
        workspaceId: workspace.id,
        runtimeId: runtime.id,
        code: "browser-default",
        name: "Default Chromium",
        platform: "chromium",
        version: "stable",
        status: "AVAILABLE",
        health: "HEALTHY",
      },
    });
    await prisma.browserConfiguration.upsert({
      where: { browserId: browser.id },
      update: { settings: { headless: true, leaseSeconds: 900 } },
      create: {
        workspaceId: workspace.id,
        browserId: browser.id,
        settings: { headless: true, leaseSeconds: 900 },
      },
    });

    for (const [platform, name, endpoint, healthPath, enabled] of engines) {
      const engine = await prisma.engine.upsert({
        where: { workspaceId_platform: { workspaceId: workspace.id, platform } },
        update: {
          name,
          endpoint,
          healthEndpoint: `${endpoint}${healthPath}`,
          capabilities: {
            crawl: true,
            status: true,
            health: true,
            cancel: true,
          },
          enabled,
          deletedAt: null,
        },
        create: {
          workspaceId: workspace.id,
          code: `ENG-${platform.toUpperCase()}`,
          name,
          platform,
          type: "COLLECTOR",
          endpoint,
          healthEndpoint: `${endpoint}${healthPath}`,
          version: "1.0.0",
          capabilities: {
            crawl: true,
            status: true,
            health: true,
            cancel: true,
          },
          enabled,
        },
      });
      await prisma.engineConfiguration.upsert({
        where: { workspaceId_platform: { workspaceId: workspace.id, platform } },
        update: { engineId: engine.id, enabled },
        create: {
          workspaceId: workspace.id,
          engineId: engine.id,
          platform,
          enabled,
          settings: {},
        },
      });
    }
  }
}

async function seedSystemConfiguration() {
  for (const workspace of workspaces) {
    const apiKeyHash = await hashSecret(`sios-development-api-key-${workspace.id}`);
    await prisma.apiKey.upsert({
      where: { workspaceId_name: { workspaceId: workspace.id, name: "Development API" } },
      update: {
        userId: "user-admin",
        keyPrefix: "sios_dev",
        apiKeyHash,
        scopes: ["engine.read", "engine.execute", "engine.status"],
        isActive: true,
        revokedAt: null,
      },
      create: {
        workspaceId: workspace.id,
        userId: "user-admin",
        name: "Development API",
        keyPrefix: "sios_dev",
        apiKeyHash,
        scopes: ["engine.read", "engine.execute", "engine.status"],
      },
    });

    const settings = {
      "scheduler.defaults": {
        maxRetries: 3,
        retryDelaySeconds: 30,
        exponentialBackoff: true,
        broker: "rabbitmq",
        lockProvider: "redis",
      },
      "monitoring.defaults": {
        healthIntervalSeconds: 30,
        metricsIntervalSeconds: 60,
        offlineTimeoutSeconds: 90,
      },
    };
    for (const [key, value] of Object.entries(settings)) {
      await prisma.systemSetting.upsert({
        where: { workspaceId_key: { workspaceId: workspace.id, key } },
        update: { value },
        create: { workspaceId: workspace.id, key, value },
      });
    }
  }

  const rules = [
    ["Engine Offline", "engine", "health", "EQ", 0, "CRITICAL"],
    ["Browser Offline", "browser", "health", "EQ", 0, "HIGH"],
    ["Runtime Offline", "runtime", "health", "EQ", 0, "CRITICAL"],
    ["Queue Overflow", "scheduler", "queue.length", "GT", 100, "HIGH"],
    ["Database Down", "database", "health", "EQ", 0, "CRITICAL"],
  ];
  for (const [name, source, metric, operator, threshold, severity] of rules) {
    const existing = await prisma.alertRule.findFirst({
      where: { workspaceId: null, name },
    });
    if (existing) {
      await prisma.alertRule.update({
        where: { id: existing.id },
        data: { source, metric, operator, threshold, severity, enabled: true },
      });
    } else {
      await prisma.alertRule.create({
        data: {
          name,
          source,
          metric,
          operator,
          threshold,
          severity,
          enabled: true,
        },
      });
    }
  }

  await prisma.applicationSetting.upsert({
    where: { key: "scheduler.dispatch" },
    update: {
      value: { broker: "rabbitmq", lockProvider: "redis", priorityQueue: true },
    },
    create: {
      key: "scheduler.dispatch",
      value: { broker: "rabbitmq", lockProvider: "redis", priorityQueue: true },
    },
  });
  await prisma.featureFlag.upsert({
    where: { key: "enterprise-monitoring" },
    update: { enabled: true },
    create: {
      key: "enterprise-monitoring",
      enabled: true,
      description: "Enables scheduler, monitoring, and alert modules.",
    },
  });
}

async function main() {
  await seedRoles();
  await seedWorkspacesAndUsers();
  await seedRegistries();
  await seedSystemConfiguration();
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    await prisma.$disconnect();
    process.exit(1);
  });
