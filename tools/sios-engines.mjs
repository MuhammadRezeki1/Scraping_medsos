import { spawnSync } from "node:child_process";

const action = process.argv[2] ?? "up";
const composeProjects = [
  {
    name: "SIOS infrastructure",
    file: "infrastructure/docker-compose.local.yml",
    services: ["postgres", "redis", "rabbitmq"],
  },
  {
    name: "Instagram engine",
    file: "engines/sources/instagram/docker-compose.yml",
  },
  {
    name: "Facebook engine",
    file: "engines/sources/facebook/docker-compose.yml",
  },
  {
    name: "Twitter, LinkedIn, YouTube, TikTok, and News engines",
    file: "engines/runtime/docker-compose.yml",
  },
];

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
  for (const project of composeProjects) {
    process.stdout.write(`\nStarting ${project.name}...\n`);
    runDocker([
      "compose",
      "--env-file",
      ".env",
      "-f",
      project.file,
      "up",
      "-d",
      "--build",
      "--force-recreate",
      ...(project.services ?? []),
    ]);
  }
} else if (action === "status") {
  runDocker([
    "ps",
    "--format",
    "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}",
  ]);
} else if (action === "stop") {
  for (const project of [...composeProjects].reverse()) {
    process.stdout.write(`\nStopping ${project.name}...\n`);
    runDocker([
      "compose",
      "--env-file",
      ".env",
      "-f",
      project.file,
      "down",
      "--remove-orphans",
    ]);
  }
} else {
  process.stderr.write("Usage: node tools/sios-engines.mjs <up|status|stop>\n");
  process.exit(2);
}
