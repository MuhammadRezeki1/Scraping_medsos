import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const API_URL = (process.env.ENGINE_ORCHESTRATOR_URL ?? "http://127.0.0.1:3320/api/v1").replace(
  /\/$/,
  "",
);
const INTERNAL_KEY = process.env.ENGINE_ORCHESTRATOR_INTERNAL_KEY?.trim() ?? "";
const OUTPUT_DIRECTORY = join("docs", "scraping-test-results");
const OUTPUT_FILE = join(
  OUTPUT_DIRECTORY,
  process.env.VERIFY_OUTPUT_FILE ?? "active-engine-verification.json",
);
const SELECTED_PLATFORMS = new Set(
  (process.env.VERIFY_PLATFORMS ?? "instagram,tiktok,twitter,news")
    .split(",")
    .map((platform) => platform.trim().toLowerCase())
    .filter(Boolean),
);
const SELECTED_ACTORS = new Set(
  (process.env.VERIFY_ACTORS ?? "")
    .split(",")
    .map((actor) => actor.trim())
    .filter(Boolean),
);
const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled"]);
const POLL_INTERVAL_MS = 2_000;
const JOB_TIMEOUT_MS = Number(process.env.VERIFY_JOB_TIMEOUT_MS ?? 30 * 60 * 1_000);

const tests = [
  {
    platform: "instagram",
    actor: "keyword_search",
    params: { keyword: "Mentan Amran", max_posts: 10, search_scope: "strict" },
  },
  {
    platform: "tiktok",
    actor: "keyword_search",
    params: {
      keyword: "Mentan Amran",
      max_posts: 10,
      max_hashtags: 3,
      search_scope: "strict",
    },
  },
  {
    platform: "twitter",
    actor: "twitter_search_tweets",
    params: { keyword: '"Mentan Amran" -filter:retweets', lang: "id", limit: 10 },
  },
  {
    platform: "news",
    actor: "keyword_search",
    params: { keyword: "Mentan Amran", max_articles: 10, fetch_full_text: false },
  },
].filter(
  ({ platform, actor }) =>
    SELECTED_PLATFORMS.has(platform) && (SELECTED_ACTORS.size === 0 || SELECTED_ACTORS.has(actor)),
);

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function request(path, init = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(INTERNAL_KEY ? { "X-SIOS-Internal-Key": INTERNAL_KEY } : {}),
      ...init.headers,
    },
  });
  const payload = await response.json().catch(() => ({
    message: `HTTP ${response.status}`,
  }));
  if (!response.ok) {
    const error = new Error(
      typeof payload.message === "string" ? payload.message : `HTTP ${response.status}`,
    );
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

async function runActor(test) {
  const startedAt = new Date();
  let created;
  try {
    created = await request(`/engines/${encodeURIComponent(test.platform)}/crawl`, {
      method: "POST",
      body: JSON.stringify({
        actor: test.actor,
        mode: "async",
        params: test.params,
      }),
    });
  } catch (error) {
    return {
      ...test,
      status: "submission_failed",
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      errorMessage: error.message,
      errorPayload: error.payload ?? null,
    };
  }

  const jobId = created.jobId;
  let statusPayload = created;
  let lastWarningAt = Date.now();

  while (!TERMINAL_STATUSES.has(statusPayload.status)) {
    await wait(POLL_INTERVAL_MS);
    statusPayload = await request(
      `/engines/${encodeURIComponent(test.platform)}/status/${encodeURIComponent(jobId)}`,
    );
    if (Date.now() - lastWarningAt >= JOB_TIMEOUT_MS) {
      process.stdout.write(
        `${test.platform}/${test.actor} masih ${statusPayload.status}; tetap menunggu agar job aktif tidak dibatalkan.\n`,
      );
      lastWarningAt = Date.now();
    }
  }

  let resultPayload = null;
  if (statusPayload.status === "completed") {
    resultPayload = await request(
      `/engines/${encodeURIComponent(test.platform)}/result/${encodeURIComponent(jobId)}`,
    );
  }

  return {
    ...test,
    jobId,
    status: statusPayload.status,
    records: statusPayload.records ?? 0,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    errorMessage: statusPayload.errorMessage ?? null,
    statusPayload,
    resultPayload,
  };
}

function sanitize(value, key = "") {
  if (/cookie|authorization|api.?key|secret|session.?file|token|user.?id|account.?id/i.test(key)) {
    return "[REDACTED]";
  }
  if (Array.isArray(value)) return value.map((item) => sanitize(item));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([itemKey, itemValue]) => [itemKey, sanitize(itemValue, itemKey)]),
  );
}

const results = [];
for (const test of tests) {
  process.stdout.write(`Menjalankan ${test.platform}/${test.actor} secara serial...\n`);
  results.push(await runActor(test));
}

const report = sanitize({
  generatedAt: new Date().toISOString(),
  safeguards: {
    execution: "strictly-sequential",
    maximumConcurrentJobs: 1,
    activePlatforms: [...SELECTED_PLATFORMS],
    resultSecrets: "redacted",
  },
  summary: results.map(({ platform, actor, status, records, durationMs, errorMessage }) => ({
    platform,
    actor,
    status,
    records,
    durationMs,
    errorMessage,
  })),
  results,
});

await mkdir(OUTPUT_DIRECTORY, { recursive: true });
await writeFile(OUTPUT_FILE, `${JSON.stringify(report, null, 2)}\n`, "utf8");
process.stdout.write(`${JSON.stringify(report.summary, null, 2)}\n`);
process.stdout.write(`Tersimpan: ${OUTPUT_FILE}\n`);
