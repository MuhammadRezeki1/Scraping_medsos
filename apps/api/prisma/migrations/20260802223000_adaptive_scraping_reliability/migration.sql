ALTER TYPE "JobStatus" ADD VALUE IF NOT EXISTS 'PARTIAL_SUCCESS';

CREATE TYPE "ScrapingFailureCode" AS ENUM (
  'API_CHANGED', 'ENDPOINT_REMOVED', 'LOGIN_REQUIRED', 'CHECKPOINT',
  'RATE_LIMIT', 'NETWORK_ERROR', 'TIMEOUT', 'ACCOUNT_PRIVATE',
  'ACCOUNT_NOT_FOUND', 'DOM_CHANGED', 'SELECTOR_NOT_FOUND', 'EMPTY_RESULT', 'UNKNOWN'
);

CREATE TYPE "RetrievalLayer" AS ENUM (
  'CACHE', 'OFFICIAL_ENDPOINT', 'EMBEDDED_JSON', 'DOM',
  'PLATFORM_SEARCH', 'GENERAL_SEARCH', 'LAST_CACHED_DATASET'
);

CREATE TYPE "MissionValidationStatus" AS ENUM ('PENDING', 'VALID', 'PARTIAL', 'INVALID');

ALTER TABLE "EngineJob"
  ADD COLUMN "correlationId" TEXT,
  ADD COLUMN "failureCode" "ScrapingFailureCode",
  ADD COLUMN "retryCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextRetryAt" TIMESTAMP(3),
  ADD COLUMN "currentLayer" "RetrievalLayer",
  ADD COLUMN "confidenceScore" DOUBLE PRECISION;

ALTER TABLE "SchedulerExecution"
  ADD COLUMN "correlationId" TEXT,
  ADD COLUMN "validationStatus" "MissionValidationStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "plannedTargets" JSONB,
  ADD COLUMN "progressState" JSONB;

ALTER TABLE "DatasetPost"
  ADD COLUMN "normalizedCaption" TEXT,
  ADD COLUMN "normalizedUrl" TEXT,
  ADD COLUMN "normalizedAuthor" TEXT,
  ADD COLUMN "contentHash" TEXT,
  ADD COLUMN "duplicateOfId" TEXT,
  ADD COLUMN "retrievalLayer" "RetrievalLayer",
  ADD COLUMN "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE TABLE "PlatformHealth" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT,
  "platform" TEXT NOT NULL,
  "endpoint" TEXT NOT NULL,
  "latencyMs" INTEGER,
  "httpStatus" INTEGER,
  "domStatus" BOOLEAN,
  "loginRequired" BOOLEAN NOT NULL DEFAULT false,
  "rateLimited" BOOLEAN NOT NULL DEFAULT false,
  "selectorStatus" TEXT,
  "lastSuccess" TIMESTAMP(3),
  "lastFailure" TIMESTAMP(3),
  "availability" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "failureCode" "ScrapingFailureCode",
  "detail" JSONB,
  "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformHealth_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ScrapingTrace" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "correlationId" TEXT NOT NULL,
  "executionId" TEXT,
  "engineJobId" TEXT,
  "keyword" TEXT,
  "platform" TEXT,
  "layer" "RetrievalLayer",
  "worker" TEXT,
  "retryCount" INTEGER NOT NULL DEFAULT 0,
  "event" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "failureCode" "ScrapingFailureCode",
  "confidenceScore" DOUBLE PRECISION,
  "detail" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ScrapingTrace_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AdaptiveMissionMetric" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "executionId" TEXT NOT NULL,
  "durationMs" INTEGER,
  "queueTimeMs" INTEGER,
  "retryCount" INTEGER NOT NULL DEFAULT 0,
  "datasetGrowth" INTEGER NOT NULL DEFAULT 0,
  "successRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "failureRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "etaSeconds" INTEGER,
  "validationStatus" "MissionValidationStatus" NOT NULL DEFAULT 'PENDING',
  "platformTargets" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AdaptiveMissionMetric_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WorkerHeartbeat" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT,
  "workerId" TEXT NOT NULL,
  "platform" TEXT,
  "status" TEXT NOT NULL,
  "currentTask" TEXT,
  "busySince" TIMESTAMP(3),
  "busyPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "completedJobs" INTEGER NOT NULL DEFAULT 0,
  "failedJobs" INTEGER NOT NULL DEFAULT 0,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkerHeartbeat_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SchedulerExecution_correlationId_key" ON "SchedulerExecution"("correlationId");
CREATE INDEX "SchedulerExecution_validationStatus_createdAt_idx" ON "SchedulerExecution"("validationStatus", "createdAt");
CREATE INDEX "EngineJob_correlationId_idx" ON "EngineJob"("correlationId");
CREATE INDEX "EngineJob_failureCode_createdAt_idx" ON "EngineJob"("failureCode", "createdAt");
CREATE INDEX "DatasetPost_workspaceId_contentHash_idx" ON "DatasetPost"("workspaceId", "contentHash");
CREATE INDEX "DatasetPost_workspaceId_normalizedUrl_idx" ON "DatasetPost"("workspaceId", "normalizedUrl");
CREATE INDEX "DatasetPost_duplicateOfId_idx" ON "DatasetPost"("duplicateOfId");
CREATE INDEX "PlatformHealth_workspaceId_platform_checkedAt_idx" ON "PlatformHealth"("workspaceId", "platform", "checkedAt");
CREATE INDEX "PlatformHealth_platform_checkedAt_idx" ON "PlatformHealth"("platform", "checkedAt");
CREATE INDEX "ScrapingTrace_workspaceId_correlationId_createdAt_idx" ON "ScrapingTrace"("workspaceId", "correlationId", "createdAt");
CREATE INDEX "ScrapingTrace_executionId_createdAt_idx" ON "ScrapingTrace"("executionId", "createdAt");
CREATE INDEX "ScrapingTrace_platform_failureCode_createdAt_idx" ON "ScrapingTrace"("platform", "failureCode", "createdAt");
CREATE UNIQUE INDEX "AdaptiveMissionMetric_executionId_key" ON "AdaptiveMissionMetric"("executionId");
CREATE INDEX "AdaptiveMissionMetric_workspaceId_createdAt_idx" ON "AdaptiveMissionMetric"("workspaceId", "createdAt");
CREATE INDEX "AdaptiveMissionMetric_validationStatus_createdAt_idx" ON "AdaptiveMissionMetric"("validationStatus", "createdAt");
CREATE UNIQUE INDEX "WorkerHeartbeat_workerId_key" ON "WorkerHeartbeat"("workerId");
CREATE INDEX "WorkerHeartbeat_workspaceId_status_lastSeenAt_idx" ON "WorkerHeartbeat"("workspaceId", "status", "lastSeenAt");
CREATE INDEX "WorkerHeartbeat_platform_lastSeenAt_idx" ON "WorkerHeartbeat"("platform", "lastSeenAt");
