import { spawnSync } from "node:child_process";

const action = process.argv[2] ?? "up";
const requestedTargets = process.argv.slice(3);
const engineGroups = [
  {
    target: "core",
    name: "SIOS infrastructure",
    file: "infrastructure/docker-compose.local.yml",
    services: ["postgres", "redis", "rabbitmq"],
  },
  {
    target: "instagram",
    name: "Instagram engine",
    file: "infrastructure/docker-compose.instagram.local.yml",
    services: ["instagram-postgres", "instagram-redis", "instagram-engine"],
  },
  {
    target: "twitter",
    name: "Twitter engine",
    file: "infrastructure/docker-compose.social.local.yml",
    services: ["twitter-postgres", "twitter-redis", "twitter-engine"],
  },
  {
    target: "tiktok",
    name: "TikTok engine",
    file: "infrastructure/docker-compose.social.local.yml",
    services: ["tiktok-backend", "tiktok-adapter"],
  },
  {
    target: "news",
    name: "News engine",
    file: "infrastructure/docker-compose.social.local.yml",
    services: ["news-engine"],
  },
];
const validTargets = new Set(["all", ...engineGroups.map((group) => group.target)]);

function selectedGroups({ includeCore = false } = {}) {
  const targets =
    requestedTargets.length === 0 || requestedTargets.includes("all")
      ? new Set(engineGroups.map((group) => group.target))
      : new Set(requestedTargets);

  for (const target of targets) {
    if (!validTargets.has(target)) {
      process.stderr.write(
        `Unknown target "${target}". Use core, instagram, twitter, tiktok, news, or all.\n`,
      );
      process.exit(2);
    }
  }

  if (includeCore && [...targets].some((target) => target !== "core")) {
    targets.add("core");
  }

  return engineGroups.filter((group) => targets.has(group.target));
}

function runDocker(args) {
  const result = spawnSync("docker", args, {
    cwd: process.cwd(),
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (action === "up") {
  for (const group of selectedGroups({ includeCore: true })) {
    process.stdout.write(`\nStarting ${group.name}...\n`);
    runDocker([
      "compose",
      "--env-file",
      ".env",
      "-f",
      group.file,
      "up",
      "-d",
      "--build",
      ...group.services,
    ]);
  }
} else if (action === "status") {
  runDocker(["ps", "--format", "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"]);
} else if (action === "stop") {
  for (const group of selectedGroups().reverse()) {
    process.stdout.write(`\nStopping ${group.name}...\n`);
    runDocker(["compose", "--env-file", ".env", "-f", group.file, "stop", ...group.services]);
  }
} else {
  process.stderr.write(
    "Usage: node tools/sios-engines.mjs <up|status|stop> [core|instagram|twitter|tiktok|news|all]\n",
  );
  process.exit(2);
}
