/* eslint-disable @typescript-eslint/no-require-imports */
const { PrismaClient } = require("@prisma/client");
const { hash: hashSecret } = require("@node-rs/argon2");
const { randomBytes } = require("node:crypto");
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

function loadDotEnv(filePath) {
  if (!existsSync(filePath)) return;
  const content = readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv(join(__dirname, "../../../.env"));
loadDotEnv(join(__dirname, "../.env"));

const prisma = new PrismaClient();
const isProduction = process.env.NODE_ENV === "production";

if (isProduction && !process.env.SIOS_SEED_ADMIN_PASSWORD) {
  throw new Error("SIOS_SEED_ADMIN_PASSWORD is required when seeding production");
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
    id: "user-admin",
    name: "Administrator User",
    email: "admin@sios.local",
    password: seedPassword("SIOS_SEED_ADMIN_PASSWORD", "demosios123!"),
    active: true,
    role: "Administrator",
    defaultWorkspace: "primary-intel",
    workspaces: workspaces.map(({ id }) => id),
  },
  {
    id: "user-analyst",
    name: "Analyst User",
    email: "analyst@sios.local",
    password: seedPassword("SIOS_SEED_ANALYST_PASSWORD", "demosios123!"),
    active: true,
    role: "Analyst",
    defaultWorkspace: "primary-intel",
    workspaces: ["primary-intel"],
  },
];

const retiredUserRoleNames = ["Owner", "Operator", "Viewer"];

const engines = [
  ["twitter", "Twitter/X Engine", "http://127.0.0.1:8001", "/health", true],
  ["instagram", "Instagram Engine", "http://127.0.0.1:8100", "/api/v1/health", true],
  ["tiktok", "TikTok Engine", "http://127.0.0.1:8601", "/health", true],
  ["news", "News Engine", "http://127.0.0.1:8700", "/health", true],
];

const groupedDatasetTopics = {
  Politik: [
    "Politik",
    "Prabowo",
    "Gibran",
    "Presiden",
    "Kabinet",
    "Istana",
    "DPR",
    "MPR",
    "Pemilu",
    "Pilkada",
    "Partai",
    "Menteri",
    "Reshuffle",
    "Kebijakan Presiden",
    "MBG",
    "Sekolah Rakyat",
    "Koperasi Merah Putih",
    "Danantara",
    "Hilirisasi",
    "Swasembada",
    "Efisiensi",
    "Deregulasi",
    "Investasi",
    "IKN",
    "Pangan",
    "Energi",
    "Air",
    "Perumahan",
  ],
  Ekonomi: [
    "Ekonomi",
    "Rupiah",
    "Inflasi",
    "PHK",
    "Pajak",
    "APBN",
    "UMKM",
    "Impor",
    "Ekspor",
    "Beras",
    "Gula",
    "Sawit",
    "Tebu",
    "BBM",
    "LPG",
    "Swasembada Pangan",
    "Efisiensi Anggaran",
  ],
  Sosial: [
    "Sosial",
    "ASN",
    "Tukin",
    "Honorer",
    "PPPK",
    "CPNS",
    "Guru",
    "Dosen",
    "Kesehatan",
    "BPJS",
    "Kemiskinan",
  ],
  Budaya: [
    "Budaya",
    "Radikalisme",
    "Intoleransi",
    "Hoaks",
    "Disinformasi",
    "Literasi",
    "Generasi Z",
  ],
  Hankam: [
    "Hankam",
    "TNI",
    "Polri",
    "Kemhan",
    "Panglima",
    "Alutsista",
    "Natuna",
    "Laut China Selatan",
    "Siber",
    "BSSN",
    "BIN",
    "Terorisme",
    "Pagar Laut",
    "Papua",
  ],
  Hukum: ["Hukum", "Korupsi", "KPK", "Kejaksaan", "Mahkamah", "Putusan", "Revisi UU"],
  Lingkungan: ["Lingkungan", "Karhutla", "Banjir", "Gempa", "Cuaca", "BMKG", "Sampah"],
  Internasional: [
    "Internasional",
    "ASEAN",
    "BRICS",
    "China",
    "Amerika",
    "Rusia",
    "Timur Tengah",
    "Palestina",
  ],
};

const dailyPriorityKeywords = [
  ["Prabowo", "Prabowo"],
  ["Presiden Prabowo", "Prabowo"],
  ["Tukin", "Tukin"],
  ["ASN", "ASN"],
  ["TNI", "TNI"],
  ["Polri", "Polri"],
  ["Kemhan", "Kemhan"],
  ["Korupsi", "Korupsi"],
  ["KPK", "KPK"],
  ["Pangan", "Pangan"],
  ["Beras", "Beras"],
  ["Gula", "Gula"],
  ["Tebu", "Tebu"],
  ["Inflasi", "Inflasi"],
  ["PHK", "PHK"],
  ["Investasi", "Investasi"],
  ["Hilirisasi", "Hilirisasi"],
  ["Papua", "Papua"],
  ["Makan Bergizi Gratis", "MBG"],
  ["Efisiensi Anggaran", "Efisiensi Anggaran"],
];

const priorityTopicNames = new Set(dailyPriorityKeywords.map(([, topic]) => topic.toLowerCase()));

const specialKeywordExpansions = {
  prabowo: [
    "Prabowo",
    "Presiden Prabowo",
    "Prabowo Subianto",
    "pemerintahan Prabowo",
    "kebijakan Prabowo",
  ],
  tukin: [
    "tukin",
    "tunjangan kinerja",
    "tukin ASN",
    "tukin kementerian",
    "tukin Kemhan",
    "tukin TNI",
    "tukin Polri",
    "tukin guru",
    "tukin dosen",
    "remunerasi ASN",
    "insentif pegawai",
  ],
  asn: ["ASN", "aparatur sipil negara", "pegawai ASN", "kebijakan ASN", "kesejahteraan ASN"],
  tni: ["TNI", "Tentara Nasional Indonesia", "Panglima TNI", "prajurit TNI", "kebijakan TNI"],
  polri: ["Polri", "Kepolisian RI", "Kapolri", "anggota Polri", "kebijakan Polri"],
  kemhan: [
    "Kemhan",
    "Kementerian Pertahanan",
    "Menteri Pertahanan",
    "kebijakan pertahanan",
    "anggaran pertahanan",
  ],
  korupsi: ["Korupsi", "kasus korupsi", "tersangka korupsi", "tipikor", "pemberantasan korupsi"],
  kpk: [
    "KPK",
    "Komisi Pemberantasan Korupsi",
    "penyidikan KPK",
    "operasi tangkap tangan",
    "OTT KPK",
  ],
  pangan: ["Pangan", "ketahanan pangan", "harga pangan", "stok pangan", "produksi pangan"],
  beras: ["Beras", "harga beras", "stok beras", "impor beras", "produksi beras"],
  gula: ["Gula", "harga gula", "impor gula", "produksi gula", "swasembada gula"],
  tebu: ["Tebu", "petani tebu", "produksi tebu", "pabrik gula", "swasembada gula"],
  inflasi: [
    "Inflasi",
    "inflasi Indonesia",
    "pengendalian inflasi",
    "harga kebutuhan pokok",
    "daya beli",
  ],
  phk: ["PHK", "pemutusan hubungan kerja", "korban PHK", "gelombang PHK", "tenaga kerja"],
  investasi: [
    "Investasi",
    "investasi Indonesia",
    "realisasi investasi",
    "investor asing",
    "iklim investasi",
  ],
  hilirisasi: [
    "Hilirisasi",
    "hilirisasi industri",
    "hilirisasi mineral",
    "hilirisasi nikel",
    "nilai tambah industri",
  ],
  papua: ["Papua", "Papua Tengah", "Papua Pegunungan", "keamanan Papua", "pembangunan Papua"],
  mbg: [
    "MBG",
    "Makan Bergizi Gratis",
    "Program MBG",
    "program gizi sekolah",
    "dapur MBG",
    "Badan Gizi Nasional",
    "BGN",
    "SPPG",
  ],
  "efisiensi anggaran": [
    "Efisiensi Anggaran",
    "penghematan anggaran",
    "pemangkasan anggaran",
    "efisiensi APBN",
  ],
};

const officialMediaSources = [
  ["Detik", "detikcom", "detikcom", "detikcom", "detik.com"],
  ["Kompas", "kompascom", "kompascom", "kompascom", "kompas.com"],
  ["CNN Indonesia", "cnnindonesia", "cnnindonesia", "CNNIndonesia", "cnnindonesia.com"],
  ["Tempo", "tempodotco", "tempodotco", "tempodotco", "tempo.co"],
  ["Liputan6", "liputan6", "liputan6", "liputan6dotcom", "liputan6.com"],
  ["Kumparan", "kumparan", "kumparan", "kumparan", "kumparan.com"],
  ["Antara", "antara.news", "antaranews", "antaranews", "antaranews.com"],
  ["Metro TV", "metrotv", "metrotv", "Metro_TV", "metrotvnews.com"],
  ["TV One", "tvonenews", "tvonenews", "tvOneNews", "tvonenews.com"],
  ["CNBC Indonesia", "cnbcindonesia", "cnbcindonesia", "CNBCIndonesia", "cnbcindonesia.com"],
  ["Bisnis Indonesia", "bisniscom", "bisniscom", "Bisniscom", "bisnis.com"],
  ["Kontan", "kontannews", "kontannews", "kontannews", "kontan.co.id"],
  ["Republika", "republikaonline", "republikaonline", "republikaonline", "republika.co.id"],
  ["Beritasatu", "beritasatu", "beritasatu", "Beritasatu", "beritasatu.com"],
  ["SINDOnews", "sindonews", "sindonews", "SINDOnews", "sindonews.com"],
  ["IDX Channel", "idx_channel", "idx_channel", "idx_channel", "idxchannel.com"],
];

function slugifyTopic(value) {
  return value
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function keywordExpansions(topic) {
  const normalized = topic.trim().toLowerCase();
  const base = specialKeywordExpansions[normalized] ?? [
    topic,
    `${topic} Indonesia`,
    `${topic} pemerintah`,
    `${topic} terbaru`,
    `kebijakan ${topic}`,
  ];
  return [...new Map(base.map((item) => [item.trim().toLowerCase(), item.trim()])).values()];
}

function asDate(value, fallback = new Date()) {
  if (!value) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date;
}

function asBigInt(value) {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isFinite(value))
    return BigInt(Math.max(0, Math.trunc(value)));
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  return 0n;
}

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

  const retiredUsers = await prisma.user.findMany({
    where: { role: { name: { in: retiredUserRoleNames } } },
    select: { id: true },
  });
  const retiredUserIds = retiredUsers.map(({ id }) => id);
  if (retiredUserIds.length === 0) return;

  const retiredAt = new Date();
  await prisma.$transaction([
    prisma.refreshToken.deleteMany({ where: { userId: { in: retiredUserIds } } }),
    prisma.userSession.deleteMany({ where: { userId: { in: retiredUserIds } } }),
    prisma.passwordResetToken.deleteMany({ where: { userId: { in: retiredUserIds } } }),
    prisma.apiKey.updateMany({
      where: { userId: { in: retiredUserIds } },
      data: { isActive: false, revokedAt: retiredAt },
    }),
    prisma.userWorkspace.deleteMany({ where: { userId: { in: retiredUserIds } } }),
    prisma.user.updateMany({
      where: { id: { in: retiredUserIds } },
      data: { active: false, deletedAt: retiredAt },
    }),
  ]);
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

async function seedDatasetTaxonomy(workspaceId) {
  const topicByName = new Map();
  const keywordByKey = new Map();

  for (const [category, topics] of Object.entries(groupedDatasetTopics)) {
    for (const name of topics) {
      const trending = priorityTopicNames.has(name.toLowerCase());
      const topic = await prisma.masterTopic.upsert({
        where: {
          workspaceId_slug: { workspaceId, slug: slugifyTopic(name) },
        },
        create: {
          workspaceId,
          category,
          name,
          slug: slugifyTopic(name),
          priority: trending ? 5 : 3,
          trending,
        },
        update: {
          category,
          priority: trending ? 5 : 3,
          trending,
          active: true,
        },
      });
      topicByName.set(name.toLowerCase(), topic);

      for (const keyword of keywordExpansions(name)) {
        const normalizedKeyword = keyword.toLowerCase();
        const row = await prisma.datasetKeyword.upsert({
          where: {
            workspaceId_masterTopicId_normalizedKeyword: {
              workspaceId,
              masterTopicId: topic.id,
              normalizedKeyword,
            },
          },
          create: {
            workspaceId,
            masterTopicId: topic.id,
            keyword,
            normalizedKeyword,
            priority: trending ? 5 : 3,
            nextCrawlAt: new Date(),
          },
          update: {
            keyword,
            priority: trending ? 5 : 3,
          },
        });
        keywordByKey.set(`${topic.id}:${normalizedKeyword}`, row);
      }
    }
  }

  for (const [keyword, masterTopic] of dailyPriorityKeywords) {
    const topic = topicByName.get(masterTopic.toLowerCase());
    if (!topic) continue;
    const normalizedKeyword = keyword.toLowerCase();
    const row = await prisma.datasetKeyword.upsert({
      where: {
        workspaceId_masterTopicId_normalizedKeyword: {
          workspaceId,
          masterTopicId: topic.id,
          normalizedKeyword,
        },
      },
      create: {
        workspaceId,
        masterTopicId: topic.id,
        keyword,
        normalizedKeyword,
        priority: 5,
        nextCrawlAt: new Date(),
      },
      update: {
        keyword,
        priority: 5,
      },
    });
    keywordByKey.set(`${topic.id}:${normalizedKeyword}`, row);
  }

  return { topicByName, keywordByKey };
}

async function seedBaselineDataset(workspaceId, taxonomy) {
  const now = new Date();
  const platforms = ["instagram", "tiktok", "twitter", "news"];
  let index = 0;

  for (const [keyword, masterTopic] of dailyPriorityKeywords) {
    const topic = taxonomy.topicByName.get(masterTopic.toLowerCase());
    if (!topic) continue;
    const keywordRow = taxonomy.keywordByKey.get(`${topic.id}:${keyword.toLowerCase()}`) ?? null;

    for (const platform of platforms) {
      const source = officialMediaSources[index % officialMediaSources.length];
      const [displayName, instagram, tiktok, twitter, domain] = source;
      const handle =
        platform === "instagram"
          ? instagram
          : platform === "tiktok"
            ? tiktok
            : platform === "twitter"
              ? twitter
              : domain;
      const externalId = `seed-${platform}-${slugifyTopic(keyword)}-${index}`;
      const postedAt = new Date(now.getTime() - (index % 28) * 24 * 60 * 60 * 1000);
      const sourceUrl =
        platform === "news"
          ? `https://${domain}/sios-seed/${slugifyTopic(keyword)}`
          : platform === "twitter"
            ? `https://x.com/${handle}/status/${1000000000000 + index}`
            : `https://www.${platform}.com/@${handle}/video/${1000000000000 + index}`;
      const post = await prisma.datasetPost.upsert({
        where: { workspaceId_platform_externalId: { workspaceId, platform, externalId } },
        create: {
          workspaceId,
          platform,
          externalId,
          masterTopicId: topic.id,
          keywordId: keywordRow?.id ?? null,
          sourceUrl,
          thumbnailUrl: `https://picsum.photos/seed/sios-${platform}-${index}/800/600`,
          text: `${displayName} memuat pembahasan ${keyword} dalam konteks ${topic.category}. Data seed ini mewakili sumber media resmi untuk validasi dashboard, Dataset Center, dan workflow issue monitoring.`,
          authorUsername: handle,
          authorDisplayName: displayName,
          authorAvatarUrl: `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=111827&color=facc15`,
          authorProfileUrl:
            platform === "news" ? `https://${domain}` : sourceUrl.split("/video/")[0],
          verified: true,
          official: true,
          mediaType: platform === "news" ? "article" : "post",
          language: "id",
          postedAt,
          likeCount: BigInt(1000 + index * 17),
          commentCount: BigInt(40 + (index % 12) * 7),
          viewCount: BigInt(8000 + index * 131),
          shareCount: BigInt(10 + (index % 8) * 5),
          followerCount: BigInt(100000 + index * 1000),
          aiTopic: `${topic.category} / ${topic.name}`,
          aiConfidence: 0.82,
          permanent: true,
          metadata: { seed: true, sourceName: displayName, sourceDomain: domain },
        },
        update: {
          masterTopicId: topic.id,
          keywordId: keywordRow?.id ?? null,
          sourceUrl,
          thumbnailUrl: `https://picsum.photos/seed/sios-${platform}-${index}/800/600`,
          text: `${displayName} memuat pembahasan ${keyword} dalam konteks ${topic.category}. Data seed ini mewakili sumber media resmi untuk validasi dashboard, Dataset Center, dan workflow issue monitoring.`,
          authorUsername: handle,
          authorDisplayName: displayName,
          authorAvatarUrl: `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=111827&color=facc15`,
          authorProfileUrl:
            platform === "news" ? `https://${domain}` : sourceUrl.split("/video/")[0],
          verified: true,
          official: true,
          postedAt,
          likeCount: BigInt(1000 + index * 17),
          commentCount: BigInt(40 + (index % 12) * 7),
          viewCount: BigInt(8000 + index * 131),
          shareCount: BigInt(10 + (index % 8) * 5),
          followerCount: BigInt(100000 + index * 1000),
          aiTopic: `${topic.category} / ${topic.name}`,
          aiConfidence: 0.82,
          permanent: true,
          archivedAt: null,
          metadata: { seed: true, sourceName: displayName, sourceDomain: domain },
        },
      });

      await prisma.datasetSnapshot.deleteMany({ where: { datasetPostId: post.id } });
      await prisma.datasetSnapshot.create({
        data: {
          datasetPostId: post.id,
          likeCount: post.likeCount,
          commentCount: post.commentCount,
          viewCount: post.viewCount,
          shareCount: post.shareCount,
          followerCount: post.followerCount,
          capturedAt: now,
        },
      });

      for (let commentIndex = 0; commentIndex < 3; commentIndex += 1) {
        await prisma.datasetComment.upsert({
          where: {
            datasetPostId_externalId: {
              datasetPostId: post.id,
              externalId: `${externalId}-comment-${commentIndex}`,
            },
          },
          create: {
            datasetPostId: post.id,
            externalId: `${externalId}-comment-${commentIndex}`,
            text:
              commentIndex === 0
                ? `Komentar publik mendukung pembahasan ${keyword} dan meminta kebijakan dijalankan transparan.`
                : commentIndex === 1
                  ? `Komentar publik mengkritik risiko implementasi ${keyword} dan meminta pengawasan.`
                  : `Komentar publik meminta data lanjutan tentang ${keyword}.`,
            authorUsername: `seed_user_${index}_${commentIndex}`,
            authorDisplayName: `Seed User ${commentIndex + 1}`,
            likeCount: BigInt(5 + commentIndex * 3),
            postedAt,
          },
          update: {
            text:
              commentIndex === 0
                ? `Komentar publik mendukung pembahasan ${keyword} dan meminta kebijakan dijalankan transparan.`
                : commentIndex === 1
                  ? `Komentar publik mengkritik risiko implementasi ${keyword} dan meminta pengawasan.`
                  : `Komentar publik meminta data lanjutan tentang ${keyword}.`,
            likeCount: BigInt(5 + commentIndex * 3),
            postedAt,
          },
        });
      }
      index += 1;
    }
  }
}

async function importDatasetSnapshot(workspaceId, taxonomy) {
  const snapshotPath = join(__dirname, "dataset-snapshot.seed.json");
  if (!existsSync(snapshotPath)) return { imported: false, posts: 0 };
  const payload = JSON.parse(readFileSync(snapshotPath, "utf8"));
  const sourceWorkspace =
    payload.workspaces?.find((item) => item.workspaceId === workspaceId) ?? payload.workspaces?.[0];
  if (!sourceWorkspace) return { imported: false, posts: 0 };

  const topicIdMap = new Map();
  const keywordIdMap = new Map();
  for (const item of sourceWorkspace.masterTopics ?? []) {
    const topic = await prisma.masterTopic.upsert({
      where: { workspaceId_slug: { workspaceId, slug: item.slug } },
      create: {
        workspaceId,
        category: item.category,
        name: item.name,
        slug: item.slug,
        description: item.description ?? null,
        priority: item.priority ?? 3,
        active: item.active ?? true,
        trending: item.trending ?? false,
      },
      update: {
        category: item.category,
        name: item.name,
        description: item.description ?? null,
        priority: item.priority ?? 3,
        active: item.active ?? true,
        trending: item.trending ?? false,
      },
    });
    topicIdMap.set(item.id, topic.id);
    taxonomy.topicByName.set(item.name.toLowerCase(), topic);
  }

  for (const item of sourceWorkspace.keywords ?? []) {
    const masterTopicId = topicIdMap.get(item.masterTopicId);
    if (!masterTopicId) continue;
    const keyword = await prisma.datasetKeyword.upsert({
      where: {
        workspaceId_masterTopicId_normalizedKeyword: {
          workspaceId,
          masterTopicId,
          normalizedKeyword: item.normalizedKeyword,
        },
      },
      create: {
        workspaceId,
        masterTopicId,
        keyword: item.keyword,
        normalizedKeyword: item.normalizedKeyword,
        priority: item.priority ?? 3,
        status: item.status ?? "WAITING",
        active: item.active ?? true,
        pausedAt: item.pausedAt ? asDate(item.pausedAt) : null,
        pausedBy: item.pausedBy ?? null,
        pauseReason: item.pauseReason ?? null,
        deletedAt: item.deletedAt ? asDate(item.deletedAt) : null,
        deletedBy: item.deletedBy ?? null,
        crawlCount: item.crawlCount ?? 0,
        resultCount: item.resultCount ?? 0,
        retryCount: item.retryCount ?? 0,
        lastCrawlAt: item.lastCrawlAt ? asDate(item.lastCrawlAt) : null,
        nextCrawlAt: item.nextCrawlAt ? asDate(item.nextCrawlAt) : new Date(),
      },
      update: {
        keyword: item.keyword,
        priority: item.priority ?? 3,
        // A repeated seed must not reactivate an operator-paused or deleted
        // keyword. Lifecycle fields are restored only by the create branch.
        resultCount: item.resultCount ?? 0,
        retryCount: item.retryCount ?? 0,
        lastCrawlAt: item.lastCrawlAt ? asDate(item.lastCrawlAt) : null,
        nextCrawlAt: item.nextCrawlAt ? asDate(item.nextCrawlAt) : new Date(),
      },
    });
    keywordIdMap.set(item.id, keyword.id);
  }

  const priorityKeywordIds = (sourceWorkspace.priorityKeywordIds ?? [])
    .map((sourceKeywordId) => keywordIdMap.get(sourceKeywordId))
    .filter((keywordId) => typeof keywordId === "string");
  if (priorityKeywordIds.length > 0) {
    await prisma.systemSetting.upsert({
      where: {
        workspaceId_key: {
          workspaceId,
          key: "dataset-priority-keywords",
        },
      },
      update: { value: { ids: priorityKeywordIds } },
      create: {
        workspaceId,
        key: "dataset-priority-keywords",
        value: { ids: priorityKeywordIds },
      },
    });
  }

  let importedPosts = 0;
  for (const item of sourceWorkspace.posts ?? []) {
    const post = await prisma.datasetPost.upsert({
      where: {
        workspaceId_platform_externalId: {
          workspaceId,
          platform: item.platform,
          externalId: item.externalId,
        },
      },
      create: {
        workspaceId,
        platform: item.platform,
        externalId: item.externalId,
        masterTopicId: item.masterTopicId ? (topicIdMap.get(item.masterTopicId) ?? null) : null,
        keywordId: item.keywordId ? (keywordIdMap.get(item.keywordId) ?? null) : null,
        sourceUrl: item.sourceUrl ?? null,
        thumbnailUrl: item.thumbnailUrl ?? null,
        text: item.text,
        authorUsername: item.authorUsername ?? null,
        authorDisplayName: item.authorDisplayName ?? null,
        authorAvatarUrl: item.authorAvatarUrl ?? null,
        authorProfileUrl: item.authorProfileUrl ?? null,
        authorBio: item.authorBio ?? null,
        verified: item.verified ?? false,
        official: item.official ?? true,
        mediaType: item.mediaType ?? null,
        language: item.language ?? "id",
        location: item.location ?? null,
        postedAt: item.postedAt ? asDate(item.postedAt) : null,
        likeCount: asBigInt(item.likeCount),
        commentCount: asBigInt(item.commentCount),
        viewCount: asBigInt(item.viewCount),
        shareCount: asBigInt(item.shareCount),
        bookmarkCount: asBigInt(item.bookmarkCount),
        followerCount: asBigInt(item.followerCount),
        aiTopic: item.aiTopic ?? null,
        aiConfidence: item.aiConfidence ?? null,
        permanent: item.permanent ?? false,
        metadata: item.metadata ?? {},
        archivedAt: item.archivedAt ? asDate(item.archivedAt) : null,
      },
      update: {
        masterTopicId: item.masterTopicId ? (topicIdMap.get(item.masterTopicId) ?? null) : null,
        keywordId: item.keywordId ? (keywordIdMap.get(item.keywordId) ?? null) : null,
        sourceUrl: item.sourceUrl ?? null,
        thumbnailUrl: item.thumbnailUrl ?? null,
        text: item.text,
        authorUsername: item.authorUsername ?? null,
        authorDisplayName: item.authorDisplayName ?? null,
        authorAvatarUrl: item.authorAvatarUrl ?? null,
        authorProfileUrl: item.authorProfileUrl ?? null,
        verified: item.verified ?? false,
        official: item.official ?? true,
        postedAt: item.postedAt ? asDate(item.postedAt) : null,
        likeCount: asBigInt(item.likeCount),
        commentCount: asBigInt(item.commentCount),
        viewCount: asBigInt(item.viewCount),
        shareCount: asBigInt(item.shareCount),
        bookmarkCount: asBigInt(item.bookmarkCount),
        followerCount: asBigInt(item.followerCount),
        aiTopic: item.aiTopic ?? null,
        aiConfidence: item.aiConfidence ?? null,
        permanent: item.permanent ?? false,
        metadata: item.metadata ?? {},
        archivedAt: item.archivedAt ? asDate(item.archivedAt) : null,
      },
    });
    await prisma.datasetSnapshot.deleteMany({ where: { datasetPostId: post.id } });
    for (const snapshot of item.snapshots ?? []) {
      await prisma.datasetSnapshot.create({
        data: {
          datasetPostId: post.id,
          likeCount: asBigInt(snapshot.likeCount),
          commentCount: asBigInt(snapshot.commentCount),
          viewCount: asBigInt(snapshot.viewCount),
          shareCount: asBigInt(snapshot.shareCount),
          bookmarkCount: asBigInt(snapshot.bookmarkCount),
          followerCount: asBigInt(snapshot.followerCount),
          capturedAt: asDate(snapshot.capturedAt),
        },
      });
    }
    for (const comment of item.comments ?? []) {
      await prisma.datasetComment.upsert({
        where: {
          datasetPostId_externalId: {
            datasetPostId: post.id,
            externalId: comment.externalId,
          },
        },
        create: {
          datasetPostId: post.id,
          externalId: comment.externalId,
          text: comment.text,
          authorUsername: comment.authorUsername ?? null,
          authorDisplayName: comment.authorDisplayName ?? null,
          authorAvatarUrl: comment.authorAvatarUrl ?? null,
          likeCount: asBigInt(comment.likeCount),
          replyCount: asBigInt(comment.replyCount),
          postedAt: comment.postedAt ? asDate(comment.postedAt) : null,
          sentiment: comment.sentiment ?? null,
          stance: comment.stance ?? null,
          metadata: comment.metadata ?? {},
        },
        update: {
          text: comment.text,
          authorUsername: comment.authorUsername ?? null,
          authorDisplayName: comment.authorDisplayName ?? null,
          authorAvatarUrl: comment.authorAvatarUrl ?? null,
          likeCount: asBigInt(comment.likeCount),
          replyCount: asBigInt(comment.replyCount),
          postedAt: comment.postedAt ? asDate(comment.postedAt) : null,
          sentiment: comment.sentiment ?? null,
          stance: comment.stance ?? null,
          metadata: comment.metadata ?? {},
        },
      });
    }
    importedPosts += 1;
  }
  return { imported: true, posts: importedPosts };
}

async function seedDataset() {
  const importSnapshot = process.env.SIOS_SEED_DATASET_SNAPSHOT === "true";
  for (const workspace of workspaces) {
    const taxonomy = await seedDatasetTaxonomy(workspace.id);
    const snapshot = importSnapshot
      ? await importDatasetSnapshot(workspace.id, taxonomy)
      : { imported: false, posts: 0 };
    if (!snapshot.imported) {
      await seedBaselineDataset(workspace.id, taxonomy);
    }
  }
}

async function main() {
  await seedRoles();
  await seedWorkspacesAndUsers();
  await seedRegistries();
  await seedSystemConfiguration();
  if (process.env.SIOS_SEED_DATASET === "true") {
    await seedDataset();
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    await prisma.$disconnect();
    process.exit(1);
  });
