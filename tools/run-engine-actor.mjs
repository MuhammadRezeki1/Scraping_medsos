/* eslint-disable no-console */

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  const name = process.argv[index];
  const value = process.argv[index + 1];
  if (!name?.startsWith("--") || value === undefined) {
    console.error("Arguments must use --name value pairs.");
    process.exit(1);
  }
  args.set(name.slice(2), value);
}

const required = (name, environmentName) => {
  const value = args.get(name) || process.env[environmentName];
  if (!value) {
    console.error(`Missing --${name} or ${environmentName}.`);
    process.exit(1);
  }
  return value;
};

const platform = required("platform", "SIOS_ENGINE_PLATFORM");
const actorId = required("actor", "SIOS_ENGINE_ACTOR");
const investigationId = required(
  "investigation",
  "SIOS_INVESTIGATION_ID",
);
const clientId = required("client-id", "SIOS_ENGINE_CLIENT_ID");
const apiKey = required("api-key", "SIOS_ENGINE_API_KEY");
const apiUrl = (
  args.get("api-url") ||
  process.env.SIOS_API_URL ||
  "http://127.0.0.1:3100/api/v1"
).replace(/\/$/, "");

let params;
try {
  params = JSON.parse(args.get("params") || "{}");
} catch {
  console.error("--params must be a valid JSON object.");
  process.exit(1);
}

const response = await fetch(
  `${apiUrl}/engine-access/${encodeURIComponent(platform)}/actors/${encodeURIComponent(actorId)}/run`,
  {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-sios-client-id": clientId,
      "x-sios-api-key": apiKey,
    },
    body: JSON.stringify({
      investigationId,
      mode: args.get("mode") || "async",
      priority: Number(args.get("priority") || 3),
      params,
    }),
  },
);

const payload = await response.json().catch(() => ({
  message: `HTTP ${response.status}`,
}));
console.log(JSON.stringify(payload, null, 2));
if (!response.ok) process.exit(1);
