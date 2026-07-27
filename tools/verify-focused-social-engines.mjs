import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const API_URL = (
  process.env.ENGINE_ORCHESTRATOR_URL ?? "http://127.0.0.1:3200/api/v1"
).replace(/\/$/, "");
const OUTPUT_DIRECTORY = join("docs", "scraping-test-results");
const OUTPUT_FILE = join(
  OUTPUT_DIRECTORY,
  process.env.VERIFY_OUTPUT_FILE ??
    "facebook-linkedin-tiktok-warmup-verification-20260724.json",
);
const SELECTED_PLATFORMS = new Set(
  (process.env.VERIFY_PLATFORMS ?? "facebook,linkedin,tiktok")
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
const JOB_TIMEOUT_MS = 8 * 60 * 1_000;

const tests = [
  {
    platform: "facebook",
    actor: "keyword_search",
    params: { keyword: "prabowo", max_posts: 2, sort_by: "recent" },
  },
  {
    platform: "facebook",
    actor: "hashtag_search",
    params: { hashtag: "prabowo", max_posts: 2 },
  },
  {
    platform: "linkedin",
    actor: "search_people",
    params: { keyword: "prabowo", limit: 2, max_scrolls: 1 },
  },
  {
    platform: "linkedin",
    actor: "search_companies",
    params: { keyword: "prabowo", limit: 2, max_scrolls: 1 },
  },
  {
    platform: "tiktok",
    actor: "keyword_search",
    params: { keyword: "prabowo", max_posts: 2, max_hashtags: 1 },
  },
  {
    platform: "tiktok",
    actor: "hashtag_search",
    params: { hashtag: "prabowo", max_posts: 2 },
  },
].filter(
  ({ platform, actor }) =>
    SELECTED_PLATFORMS.has(platform) &&
    (SELECTED_ACTORS.size === 0 || SELECTED_ACTORS.has(actor)),
);

const wait = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function request(path, init) {
  const response = await fetch(`${API_URL}${path}`, init);
  const payload = await response.json().catch(() => ({
    message: `HTTP ${response.status}`,
  }));
  if (!response.ok) {
    const error = new Error(
      typeof payload.message === "string"
        ? payload.message
        : `HTTP ${response.status}`,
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
    created = await request(
      `/engines/${encodeURIComponent(test.platform)}/crawl`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          actor: test.actor,
          mode: "async",
          params: test.params,
        }),
      },
    );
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
  const deadline = Date.now() + JOB_TIMEOUT_MS;
  let statusPayload = created;

  while (!TERMINAL_STATUSES.has(statusPayload.status) && Date.now() < deadline) {
    await wait(POLL_INTERVAL_MS);
    try {
      statusPayload = await request(
        `/engines/${encodeURIComponent(test.platform)}/status/${encodeURIComponent(jobId)}`,
      );
    } catch (error) {
      statusPayload = {
        ...statusPayload,
        status: "poll_failed",
        errorMessage: error.message,
        errorPayload: error.payload ?? null,
      };
      break;
    }
  }

  if (!TERMINAL_STATUSES.has(statusPayload.status)) {
    statusPayload = {
      ...statusPayload,
      status: statusPayload.status === "poll_failed" ? "poll_failed" : "timeout",
      errorMessage:
        statusPayload.errorMessage ??
        `Job did not finish within ${JOB_TIMEOUT_MS / 1000} seconds`,
    };
  }

  let resultPayload = null;
  if (statusPayload.status === "completed") {
    try {
      resultPayload = await request(
        `/engines/${encodeURIComponent(test.platform)}/result/${encodeURIComponent(jobId)}`,
      );
    } catch (error) {
      resultPayload = {
        resultReadError: error.message,
        errorPayload: error.payload ?? null,
      };
    }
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

function findLinkedInPersonUrl(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const match = findLinkedInPersonUrl(item);
      if (match) return match;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  for (const [key, item] of Object.entries(value)) {
    if (
      typeof item === "string" &&
      (key === "linkedin_url" || key === "url") &&
      item.includes("linkedin.com/in/")
    ) {
      return item;
    }
    const match = findLinkedInPersonUrl(item);
    if (match) return match;
  }
  return null;
}

function sanitize(value, key = "") {
  if (
    /cookie|authorization|api.?key|secret|session.?file|token|user.?id|account.?id/i.test(
      key,
    )
  ) {
    return "[REDACTED]";
  }
  if (Array.isArray(value)) return value.map((item) => sanitize(item));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([itemKey, itemValue]) => [
      itemKey,
      sanitize(itemValue, itemKey),
    ]),
  );
}

const health = {};
for (const platform of SELECTED_PLATFORMS) {
  health[platform] = {
    health: await request(`/engines/${platform}/health`),
    session: await request(`/engines/${platform}/session`),
  };
}

const results = [];
for (const test of tests) {
  process.stdout.write(`Running ${test.platform}/${test.actor}...\n`);
  results.push(await runActor(test));
}

const peopleResult = results.find(
  (item) =>
    item.platform === "linkedin" &&
    item.actor === "search_people" &&
    item.status === "completed",
);
const personUrl = findLinkedInPersonUrl(peopleResult?.resultPayload);
if (SELECTED_PLATFORMS.has("linkedin") && personUrl) {
  process.stdout.write("Running linkedin/person from search result...\n");
  results.push(
    await runActor({
      platform: "linkedin",
      actor: "person",
      params: { url: personUrl },
    }),
  );
}

const report = sanitize({
  generatedAt: new Date().toISOString(),
  query: "prabowo",
  safeguards: {
    execution: "sequential",
    warmupSeconds: "3-5",
    maximumConcurrentJobsPerTestRunner: 1,
    resultSecrets: "redacted",
  },
  health,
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
process.stdout.write(`Saved ${OUTPUT_FILE}\n`);
