import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const envPath = resolve(root, ".env");
const errors = [];
const notes = [];

function fail(message) {
  errors.push(message);
}

function parseEnv(contents) {
  const values = new Map();
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const name = trimmed.slice(0, separator).trim();
    const value = trimmed
      .slice(separator + 1)
      .trim()
      .replace(/^(['"])(.*)\1$/, "$2");
    values.set(name, value);
  }
  return values;
}

if (!existsSync(envPath)) {
  fail(".env tidak ditemukan");
}

const env = existsSync(envPath) ? parseEnv(readFileSync(envPath, "utf8")) : new Map();

function required(name, minimumLength = 1) {
  const value = env.get(name) ?? "";
  if (value.length < minimumLength || /replace-with|change-me/i.test(value)) {
    fail(`${name} belum dikonfigurasi dengan nilai yang aman`);
  }
  return value;
}

function validUrl(name, fallback) {
  const value = env.get(name) || fallback;
  try {
    const parsed = new URL(value);
    if (
      !["http:", "https:", "redis:", "amqp:", "amqps:", "postgresql:"].includes(parsed.protocol)
    ) {
      fail(`${name} memakai protokol yang tidak didukung`);
    }
  } catch {
    fail(`${name} bukan URL yang valid`);
  }
  return value;
}

required("DATABASE_URL", 20);
required("JWT_SECRET", 32);
required("ENGINE_ORCHESTRATOR_INTERNAL_KEY", 32);
required("AI_API_KEY", 16);
required("ENGINE_TWITTER_API_KEY", 16);
required("ENGINE_INSTAGRAM_API_KEY", 16);
required("ENGINE_INSTAGRAM_ADMIN_KEY", 16);
required("ENGINE_TIKTOK_API_KEY", 16);
required("ENGINE_NEWS_API_KEY", 16);

validUrl("ENGINE_ORCHESTRATOR_URL", "http://127.0.0.1:3320");
validUrl("SIOS_API_URL", "http://127.0.0.1:3310");
validUrl("ENGINE_TWITTER_BASE_URL", "http://127.0.0.1:8001");
validUrl("ENGINE_INSTAGRAM_BASE_URL", "http://127.0.0.1:8100");
validUrl("ENGINE_TIKTOK_BASE_URL", "http://127.0.0.1:8601");
validUrl("ENGINE_NEWS_BASE_URL", "http://127.0.0.1:8700");
validUrl("AI_API_BASE_URL", "https://9router.netkrida.cloud/v1");
validUrl("REDIS_URL", "redis://127.0.0.1:6380");
validUrl("RABBITMQ_URL", "amqp://127.0.0.1:5673");

for (const platform of ["FACEBOOK", "LINKEDIN", "YOUTUBE"]) {
  if ((env.get(`ENGINE_${platform}_ENABLED`) ?? "false").toLowerCase() !== "false") {
    fail(`ENGINE_${platform}_ENABLED harus false karena platform sudah dikeluarkan dari runtime`);
  }
}

for (const name of [
  "ENGINE_QUEUE_CONCURRENCY",
  "SCHEDULER_QUEUE_CONCURRENCY",
  "REPORT_AI_QUEUE_CONCURRENCY",
]) {
  if (Number(env.get(name) ?? "1") !== 1) {
    fail(`${name} harus 1 untuk menjaga beban RAM dan urutan eksekusi`);
  }
}

for (const [name, expected] of [
  ["ENGINE_RUNTIME_AUTOMATION", "false"],
  ["ENGINE_RUNTIME_PREWARM", "false"],
  ["ENGINE_RUNTIME_AUTO_STOP", "true"],
  ["ENGINE_RUNTIME_SINGLE_PLATFORM", "true"],
]) {
  if ((env.get(name) ?? expected).toLowerCase() !== expected) {
    fail(`${name} harus ${expected} untuk deployment Compose dengan service engine permanen`);
  }
}

const sourceChecks = [
  {
    file: "apps/api/src/modules/engine/engine.service.ts",
    marker: 'new Set(["twitter", "instagram", "tiktok", "news"])',
    label: "Core API active engine set",
  },
  {
    file: "services/engine-orchestrator/src/infrastructure/registry/environment-engine.registry.ts",
    marker: 'new Set<SourcePlatform>(["twitter", "instagram", "tiktok", "news"])',
    label: "Orchestrator active engine set",
  },
];
for (const check of sourceChecks) {
  const path = resolve(root, check.file);
  if (!existsSync(path) || !readFileSync(path, "utf8").includes(check.marker)) {
    fail(`${check.label} tidak sesuai platform aktif`);
  }
}

for (const file of [
  "infrastructure/docker-compose.local.yml",
  "infrastructure/docker-compose.instagram.local.yml",
  "infrastructure/docker-compose.social.local.yml",
]) {
  const path = resolve(root, file);
  const contents = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (!contents) {
    fail(`${file} tidak ditemukan`);
    continue;
  }
  if (/^\s{2}(facebook|linkedin|youtube)[\w-]*:\s*$/im.test(contents)) {
    fail(`${file} masih mendefinisikan service Facebook/LinkedIn/YouTube`);
  }
}

for (const file of [
  "infrastructure/docker-compose.local.yml",
  "infrastructure/docker-compose.instagram.local.yml",
  "infrastructure/docker-compose.social.local.yml",
]) {
  const contents = readFileSync(resolve(root, file), "utf8");
  if (contents.includes("redis:7.4-alpine") && !contents.includes('"--maxmemory"')) {
    fail(`${file} memiliki Redis tanpa maxmemory`);
  }
}

notes.push("Platform aktif: Instagram, TikTok, Twitter/X, News");
notes.push("Queue concurrency: 1 (serial dan hemat RAM)");
notes.push(
  "Runtime engine: dikelola Compose; Core API tidak menjalankan Docker dari dalam container",
);
notes.push("AI provider dan seluruh kunci engine: terkonfigurasi");
notes.push("Pemeriksaan ini tidak membuka network, Docker, WSL, atau service");

if (errors.length > 0) {
  process.stderr.write(`Konfigurasi SIOS belum aman:\n- ${errors.join("\n- ")}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`Konfigurasi SIOS valid.\n- ${notes.join("\n- ")}\n`);
}
