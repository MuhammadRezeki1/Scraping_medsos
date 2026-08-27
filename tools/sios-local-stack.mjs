/* eslint-disable no-console */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import net from "node:net";
import { platform } from "node:os";

const isWindows = platform() === "win32";
const children = [];

function loadDotEnv(filePath = ".env") {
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

loadDotEnv();
if (isWindows && process.env.DATABASE_URL?.includes("host.docker.internal")) {
  process.env.DATABASE_URL = process.env.DATABASE_URL.replace("host.docker.internal", "127.0.0.1");
}
process.env.NODE_ENV = process.env.SIOS_LOCAL_NODE_ENV ?? "development";

const services = [
  {
    name: "SIOS Core API",
    port: 3310,
    refreshExisting: true,
    env: {
      PORT: "3310",
      NODE_ENV: process.env.NODE_ENV,
    },
    build: ["--filter", "api", "build"],
    start: ["--filter", "api", "start"],
  },
  {
    name: "Engine Orchestrator",
    port: 3320,
    refreshExisting: true,
    env: {
      PORT: "3320",
      NODE_ENV: process.env.NODE_ENV,
    },
    build: ["--filter", "@sios/engine-orchestrator", "build"],
    start: ["--filter", "@sios/engine-orchestrator", "start"],
  },
  {
    name: "SIOS Web",
    port: 3000,
    env: {
      PORT: "3000",
      NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL ?? "/api/v1",
    },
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
    env: { ...process.env, ...(service.env ?? {}) },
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
    env: process.env,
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
    env: { ...process.env, ...(service.env ?? {}) },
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

async function startCloudflareTunnel() {
  const executable = resolve(".tools", isWindows ? "cloudflared.exe" : "cloudflared");
  const config = resolve(".runtime", "cloudflared", "config.yml");
  if (!existsSync(executable) || !existsSync(config)) return;

  const processCheck = isWindows
    ? spawnSync("tasklist.exe", ["/FI", "IMAGENAME eq cloudflared.exe", "/NH"], {
        encoding: "utf8",
        windowsHide: true,
      })
    : spawnSync("pgrep", ["-x", "cloudflared"], { encoding: "utf8" });
  const tunnelRunning = isWindows
    ? processCheck.status === 0 && /cloudflared\.exe/i.test(processCheck.stdout ?? "")
    : processCheck.status === 0;
  if (tunnelRunning) {
    console.log("Cloudflare Tunnel is already running.");
    return;
  }

  console.log("Starting Cloudflare Tunnel for the configured public hostname...");
  const child = spawn(executable, ["tunnel", "--config", config, "run"], {
    cwd: process.cwd(),
    stdio: "inherit",
    windowsHide: true,
  });
  children.push(child);
  child.once("exit", (code, signal) => {
    if (signal) console.log(`Cloudflare Tunnel stopped by ${signal}.`);
    else if (code && code !== 0) {
      console.error(`Cloudflare Tunnel stopped with exit code ${code}.`);
    }
  });
}

async function main() {
  if (process.env.SIOS_SKIP_ENGINE_BOOTSTRAP !== "1") {
    runStep("Ensuring local infrastructure", ["dev:engines", "core"]);
  }
  runStep("Building shared engine contracts", ["--filter", "@sios/engine-contracts", "build"]);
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

  await startCloudflareTunnel();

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
