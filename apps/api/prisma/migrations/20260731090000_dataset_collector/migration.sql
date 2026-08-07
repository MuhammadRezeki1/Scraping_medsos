CREATE TYPE "DatasetKeywordStatus" AS ENUM ('WAITING', 'RUNNING', 'COMPLETED', 'RETRY', 'PAUSED', 'CANCELLED');
CREATE TYPE "DatasetAnalysisStatus" AS ENUM ('DRAFT', 'PROCESSING', 'COMPLETED', 'FAILED');

CREATE TABLE "MasterTopic" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "description" TEXT,
  "priority" INTEGER NOT NULL DEFAULT 3,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "trending" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MasterTopic_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DatasetKeyword" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "masterTopicId" TEXT NOT NULL,
  "keyword" TEXT NOT NULL,
  "normalizedKeyword" TEXT NOT NULL,
  "priority" INTEGER NOT NULL DEFAULT 3,
  "status" "DatasetKeywordStatus" NOT NULL DEFAULT 'WAITING',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "platformCursor" INTEGER NOT NULL DEFAULT 0,
  "crawlCount" INTEGER NOT NULL DEFAULT 0,
  "resultCount" INTEGER NOT NULL DEFAULT 0,
  "retryCount" INTEGER NOT NULL DEFAULT 0,
  "lastCrawlAt" TIMESTAMP(3),
  "nextCrawlAt" TIMESTAMP(3),
  "errorMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DatasetKeyword_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DatasetPost" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "masterTopicId" TEXT,
  "keywordId" TEXT,
  "sourceUrl" TEXT,
  "thumbnailUrl" TEXT,
  "text" TEXT NOT NULL,
  "authorUsername" TEXT,
  "authorDisplayName" TEXT,
  "authorAvatarUrl" TEXT,
  "authorProfileUrl" TEXT,
  "authorBio" TEXT,
  "verified" BOOLEAN NOT NULL DEFAULT false,
  "official" BOOLEAN NOT NULL DEFAULT false,
  "mediaType" TEXT,
  "language" TEXT,
  "location" TEXT,
  "postedAt" TIMESTAMP(3),
  "likeCount" BIGINT NOT NULL DEFAULT 0,
  "commentCount" BIGINT NOT NULL DEFAULT 0,
  "viewCount" BIGINT NOT NULL DEFAULT 0,
  "shareCount" BIGINT NOT NULL DEFAULT 0,
  "bookmarkCount" BIGINT NOT NULL DEFAULT 0,
  "followerCount" BIGINT NOT NULL DEFAULT 0,
  "aiTopic" TEXT,
  "aiConfidence" DOUBLE PRECISION,
  "permanent" BOOLEAN NOT NULL DEFAULT false,
  "metadata" JSONB,
  "archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DatasetPost_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DatasetSnapshot" (
  "id" TEXT NOT NULL,
  "datasetPostId" TEXT NOT NULL,
  "likeCount" BIGINT NOT NULL DEFAULT 0,
  "commentCount" BIGINT NOT NULL DEFAULT 0,
  "viewCount" BIGINT NOT NULL DEFAULT 0,
  "shareCount" BIGINT NOT NULL DEFAULT 0,
  "bookmarkCount" BIGINT NOT NULL DEFAULT 0,
  "followerCount" BIGINT NOT NULL DEFAULT 0,
  "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DatasetSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DatasetComment" (
  "id" TEXT NOT NULL,
  "datasetPostId" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "authorUsername" TEXT,
  "authorDisplayName" TEXT,
  "authorAvatarUrl" TEXT,
  "likeCount" BIGINT NOT NULL DEFAULT 0,
  "replyCount" BIGINT NOT NULL DEFAULT 0,
  "postedAt" TIMESTAMP(3),
  "sentiment" TEXT,
  "stance" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DatasetComment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DatasetAnalysis" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "masterTopicId" TEXT,
  "title" TEXT NOT NULL,
  "status" "DatasetAnalysisStatus" NOT NULL DEFAULT 'DRAFT',
  "datasetFilter" JSONB NOT NULL,
  "datasetStep" JSONB,
  "summaryStep" JSONB,
  "entityStep" JSONB,
  "sentimentStep" JSONB,
  "trendStep" JSONB,
  "networkStep" JSONB,
  "finalStep" JSONB,
  "errorMessage" TEXT,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DatasetAnalysis_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MasterTopic_workspaceId_category_active_idx" ON "MasterTopic"("workspaceId", "category", "active");
CREATE INDEX "MasterTopic_workspaceId_priority_trending_idx" ON "MasterTopic"("workspaceId", "priority", "trending");
CREATE UNIQUE INDEX "MasterTopic_workspaceId_slug_key" ON "MasterTopic"("workspaceId", "slug");
CREATE INDEX "DatasetKeyword_workspaceId_active_status_nextCrawlAt_idx" ON "DatasetKeyword"("workspaceId", "active", "status", "nextCrawlAt");
CREATE INDEX "DatasetKeyword_workspaceId_priority_updatedAt_idx" ON "DatasetKeyword"("workspaceId", "priority", "updatedAt");
CREATE UNIQUE INDEX "DatasetKeyword_workspaceId_masterTopicId_normalizedKeyword_key" ON "DatasetKeyword"("workspaceId", "masterTopicId", "normalizedKeyword");
CREATE INDEX "DatasetPost_workspaceId_platform_postedAt_idx" ON "DatasetPost"("workspaceId", "platform", "postedAt");
CREATE INDEX "DatasetPost_workspaceId_masterTopicId_postedAt_idx" ON "DatasetPost"("workspaceId", "masterTopicId", "postedAt");
CREATE INDEX "DatasetPost_workspaceId_authorUsername_idx" ON "DatasetPost"("workspaceId", "authorUsername");
CREATE INDEX "DatasetPost_workspaceId_permanent_archivedAt_idx" ON "DatasetPost"("workspaceId", "permanent", "archivedAt");
CREATE UNIQUE INDEX "DatasetPost_workspaceId_platform_externalId_key" ON "DatasetPost"("workspaceId", "platform", "externalId");
CREATE INDEX "DatasetSnapshot_datasetPostId_capturedAt_idx" ON "DatasetSnapshot"("datasetPostId", "capturedAt");
CREATE INDEX "DatasetComment_datasetPostId_likeCount_idx" ON "DatasetComment"("datasetPostId", "likeCount");
CREATE UNIQUE INDEX "DatasetComment_datasetPostId_externalId_key" ON "DatasetComment"("datasetPostId", "externalId");
CREATE INDEX "DatasetAnalysis_workspaceId_updatedAt_idx" ON "DatasetAnalysis"("workspaceId", "updatedAt");
CREATE INDEX "DatasetAnalysis_workspaceId_masterTopicId_idx" ON "DatasetAnalysis"("workspaceId", "masterTopicId");

ALTER TABLE "MasterTopic" ADD CONSTRAINT "MasterTopic_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DatasetKeyword" ADD CONSTRAINT "DatasetKeyword_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DatasetKeyword" ADD CONSTRAINT "DatasetKeyword_masterTopicId_fkey" FOREIGN KEY ("masterTopicId") REFERENCES "MasterTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DatasetPost" ADD CONSTRAINT "DatasetPost_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DatasetPost" ADD CONSTRAINT "DatasetPost_masterTopicId_fkey" FOREIGN KEY ("masterTopicId") REFERENCES "MasterTopic"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DatasetPost" ADD CONSTRAINT "DatasetPost_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "DatasetKeyword"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DatasetSnapshot" ADD CONSTRAINT "DatasetSnapshot_datasetPostId_fkey" FOREIGN KEY ("datasetPostId") REFERENCES "DatasetPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DatasetComment" ADD CONSTRAINT "DatasetComment_datasetPostId_fkey" FOREIGN KEY ("datasetPostId") REFERENCES "DatasetPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DatasetAnalysis" ADD CONSTRAINT "DatasetAnalysis_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DatasetAnalysis" ADD CONSTRAINT "DatasetAnalysis_masterTopicId_fkey" FOREIGN KEY ("masterTopicId") REFERENCES "MasterTopic"("id") ON DELETE SET NULL ON UPDATE CASCADE;
