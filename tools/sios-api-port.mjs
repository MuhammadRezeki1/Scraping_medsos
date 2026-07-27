/* eslint-disable no-console */
import { execFileSync } from "node:child_process";
import { platform } from "node:os";

const action = process.argv[2] ?? "status";
const port = Number(process.argv[3] ?? process.env.PORT ?? 3100);

if (!Number.isInteger(port) || port <= 0) {
  console.error(`Invalid port: ${process.argv[3]}`);
  process.exit(1);
}

function run(command, args) {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

function getWindowsListeners(targetPort) {
  const output = run("netstat.exe", ["-ano"]);
  const listeners = new Set();

  for (const line of output.split(/\r?\n/)) {
    const columns = line.trim().split(/\s+/);
    if (columns.length < 5 || columns[0] !== "TCP" || columns[3] !== "LISTENING") {
      continue;
    }

    const localAddress = columns[1] ?? "";
    const pid = Number(columns[4]);
    if (localAddress.endsWith(`:${targetPort}`) && Number.isInteger(pid)) {
      listeners.add(pid);
    }
  }

  return [...listeners];
}

function getUnixListeners(targetPort) {
  const output = run("sh", ["-c", `lsof -ti tcp:${targetPort} -sTCP:LISTEN 2>/dev/null`]);
  return output
    .split(/\r?\n/)
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
}

function getListeners(targetPort) {
  return platform() === "win32" ? getWindowsListeners(targetPort) : getUnixListeners(targetPort);
}

function getWindowsProcess(pid) {
  const script = [
    `$p = Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}"`,
    "if ($p) {",
    "  [pscustomobject]@{ ProcessId = $p.ProcessId; Name = $p.Name; CommandLine = $p.CommandLine } | ConvertTo-Json -Compress",
    "}",
  ].join("; ");
  const raw = run("powershell.exe", ["-NoProfile", "-Command", script]).trim();
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getUnixProcess(pid) {
  const commandLine = run("sh", ["-c", `ps -p ${pid} -o comm= -o args= 2>/dev/null`]).trim();
  if (!commandLine) return null;

  const [name = "", ...rest] = commandLine.split(/\s+/);
  return { ProcessId: pid, Name: name, CommandLine: rest.join(" ") };
}

function getProcess(pid) {
  return platform() === "win32" ? getWindowsProcess(pid) : getUnixProcess(pid);
}

function isLocalSiosApi(processInfo) {
  const commandLine = String(processInfo?.CommandLine ?? "").toLowerCase();
  const name = String(processInfo?.Name ?? "").toLowerCase();

  return (
    name.includes("node") &&
    (commandLine.includes("apps\\api") ||
      commandLine.includes("apps/api") ||
      commandLine.includes("@nestjs") ||
      commandLine.includes("dist\\main") ||
      commandLine.includes("dist/main"))
  );
}

function stopProcess(pid) {
  if (platform() === "win32") {
    run("taskkill.exe", ["/PID", String(pid), "/F", "/T"]);
    return;
  }

  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // The process may already be gone.
  }
}

function summarize(processInfo) {
  if (!processInfo) return "unknown process";

  const commandLine = String(processInfo.CommandLine ?? "").replace(/\s+/g, " ").trim();
  return `${processInfo.Name ?? "process"} ${processInfo.ProcessId}: ${commandLine}`;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function waitForPortFree(targetPort, timeoutMs = 10000) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (getListeners(targetPort).length === 0) {
      return true;
    }

    sleep(250);
  }

  return getListeners(targetPort).length === 0;
}

function stopSiosApi(targetPort, { failWhenUnsafe }) {
  const listeners = getListeners(targetPort);
  if (listeners.length === 0) {
    console.log(`Port ${targetPort} is free.`);
    return;
  }

  let stopped = 0;
  const unsafe = [];

  for (const pid of listeners) {
    const processInfo = getProcess(pid);

    if (!isLocalSiosApi(processInfo)) {
      unsafe.push(summarize(processInfo));
      continue;
    }

    console.log(`Stopping existing SIOS Core API on port ${targetPort}: ${summarize(processInfo)}`);
    stopProcess(pid);
    stopped += 1;
  }

  if (unsafe.length > 0) {
    console.error(`Port ${targetPort} is used by a process that does not look like local SIOS API:`);
    for (const item of unsafe) {
      console.error(`- ${item}`);
    }
    console.error(`Stop it manually or set PORT and SIOS_API_URL to another port.`);
    if (failWhenUnsafe) process.exit(1);
  }

  if (stopped > 0) {
    if (!waitForPortFree(targetPort)) {
      console.error(`Stopped ${stopped} local SIOS API process(es), but port ${targetPort} is still busy.`);
      console.error(`Run "pnpm dev:api:port" to inspect the remaining listener.`);
      process.exit(1);
    }

    console.log(`Stopped ${stopped} local SIOS API process(es). Port ${targetPort} is now free.`);
  }
}

switch (action) {
  case "ensure-free":
    stopSiosApi(port, { failWhenUnsafe: true });
    break;
  case "stop":
    stopSiosApi(port, { failWhenUnsafe: false });
    break;
  case "status": {
    const listeners = getListeners(port);
    if (listeners.length === 0) {
      console.log(`Port ${port} is free.`);
      break;
    }

    console.log(`Port ${port} listeners:`);
    for (const pid of listeners) {
      console.log(`- ${summarize(getProcess(pid))}`);
    }
    break;
  }
  default:
    console.error(`Unknown action: ${action}`);
    console.error("Usage: node tools/sios-api-port.mjs <status|stop|ensure-free> [port]");
    process.exit(1);
}
