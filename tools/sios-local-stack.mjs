/* eslint-disable no-console */
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { platform } from "node:os";

const isWindows = platform() === "win32";
const children = [];

const services = [
  {
    name: "SIOS Core API",
    port: 3100,
    refreshExisting: true,
    build: ["--filter", "api", "build"],
    start: ["--filter", "api", "start"],
  },
  {
    name: "Engine Orchestrator",
    port: 3200,
    refreshExisting: true,
    build: ["--filter", "@sios/engine-orchestrator", "build"],
    start: ["--filter", "@sios/engine-orchestrator", "start"],
  },
  {
    name: "SIOS Web",
    port: 3000,
    start: ["--filter", "web", "dev"],
  },
];

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(750);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    const finish = () => {
      socket.destroy();
      resolve(false);
    };
    socket.once("error", finish);
    socket.once("timeout", finish);
  });
}

function pnpmCommand(args) {
  if (!isWindows) return { command: "pnpm", args };
  return {
    command: process.env.ComSpec ?? "cmd.exe",
    args: ["/d", "/s", "/c", ["pnpm", ...args].join(" ")],
  };
}

function runBuild(service) {
  if (!service.build) return;
  console.log(`\nBuilding ${service.name}...`);
  const command = pnpmCommand(service.build);
  const result = spawnSync(command.command, command.args, {
    cwd: process.cwd(),
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function runStep(label, args) {
  console.log(`\n${label}...`);
  const command = pnpmCommand(args);
  const result = spawnSync(command.command, command.args, {
    cwd: process.cwd(),
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function refreshServicePort(service) {
  if (!service.refreshExisting) return;
  const result = spawnSync(
    process.execPath,
    ["tools/sios-api-port.mjs", "ensure-free", String(service.port)],
    {
      cwd: process.cwd(),
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function startService(service) {
  console.log(`Starting ${service.name} on port ${service.port}...`);
  const command = pnpmCommand(service.start);
  const child = spawn(command.command, command.args, {
    cwd: process.cwd(),
    stdio: "inherit",
  });
  children.push(child);
  child.once("exit", (code, signal) => {
    if (signal) {
      console.log(`${service.name} stopped by ${signal}.`);
    } else if (code && code !== 0) {
      console.error(`${service.name} stopped with exit code ${code}.`);
    }
  });
}

async function main() {
  if (process.env.SIOS_SKIP_ENGINE_BOOTSTRAP !== "1") {
    runStep("Ensuring infrastructure and scraping engines", ["dev:engines"]);
  }
  runStep("Applying database migrations", ["--filter", "api", "db:deploy"]);
  runStep("Synchronizing local roles and demo data", ["--filter", "api", "db:seed"]);

  console.log("Checking local SIOS ports...");
  let started = 0;

  for (const service of services) {
    if (service.refreshExisting && (await isPortOpen(service.port))) {
      refreshServicePort(service);
    }
    if (await isPortOpen(service.port)) {
      console.log(
        `${service.name} already responds on port ${service.port}; skipping duplicate start.`,
      );
      continue;
    }
    runBuild(service);
    startService(service);
    started += 1;
  }

  if (started === 0) {
    console.log("All local SIOS services are already running.");
    return;
  }

  console.log(
    "\nLocal stack started. Keep this terminal open; press Ctrl+C to stop services started here.",
  );
}

function stopChildren(signal) {
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
}

process.once("SIGINT", () => {
  stopChildren("SIGINT");
  process.exit(0);
});
process.once("SIGTERM", () => {
  stopChildren("SIGTERM");
  process.exit(0);
});

await main();
