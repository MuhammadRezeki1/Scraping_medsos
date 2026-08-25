/* eslint-disable no-console */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function loadDotEnv(filePath = ".env") {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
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

const requireFromApi = createRequire(new URL("../apps/api/package.json", import.meta.url));
const { PrismaClient } = requireFromApi("@prisma/client");
const prisma = new PrismaClient();
const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const outputPath = resolve(
  repoRoot,
  process.argv[2] ?? "apps/api/prisma/dataset-snapshot.seed.json",
);
const exportKeywordId = process.env.SIOS_EXPORT_DATASET_KEYWORD_ID?.trim() || undefined;

function jsonValue(_key, value) {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  return value;
}

async function exportWorkspace(workspace) {
  const [masterTopics, keywords, posts, priorityKeywordSetting] = await Promise.all([
    prisma.masterTopic.findMany({
      where: { workspaceId: workspace.id },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    prisma.datasetKeyword.findMany({
      where: { workspaceId: workspace.id },
      orderBy: [{ priority: "desc" }, { keyword: "asc" }],
    }),
    prisma.datasetPost.findMany({
      where: {
        workspaceId: workspace.id,
        archivedAt: null,
        ...(exportKeywordId ? { keywordId: exportKeywordId } : {}),
      },
      orderBy: [{ postedAt: "desc" }, { createdAt: "desc" }],
      include: {
        snapshots: { orderBy: { capturedAt: "desc" }, take: 5 },
        comments: { orderBy: [{ likeCount: "desc" }, { createdAt: "desc" }], take: 100 },
      },
    }),
    prisma.systemSetting.findUnique({
      where: {
        workspaceId_key: {
          workspaceId: workspace.id,
          key: "dataset-priority-keywords",
        },
      },
      select: { value: true },
    }),
  ]);

  const exportedKeywordIds = new Set(keywords.map((keyword) => keyword.id));
  const configuredPriorityIds = priorityKeywordSetting?.value?.ids;
  const priorityKeywordIds = Array.isArray(configuredPriorityIds)
    ? configuredPriorityIds.filter((id) => typeof id === "string" && exportedKeywordIds.has(id))
    : [];

  return {
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    masterTopics,
    keywords,
    priorityKeywordIds,
    posts,
  };
}

async function main() {
  const workspaces = await prisma.workspace.findMany({
    where: { status: "ACTIVE" },
    orderBy: { id: "asc" },
  });
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    description: "SIOS dataset seed snapshot. Generated from local Dataset Center tables.",
    workspaces: [],
  };

  for (const workspace of workspaces) {
    payload.workspaces.push(await exportWorkspace(workspace));
  }

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(payload, jsonValue, 2)}\n`, "utf8");
  const postCount = payload.workspaces.reduce((total, item) => total + item.posts.length, 0);
  console.log(`Dataset seed exported: ${outputPath}`);
  console.log(`Workspaces: ${payload.workspaces.length}, posts: ${postCount}`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
