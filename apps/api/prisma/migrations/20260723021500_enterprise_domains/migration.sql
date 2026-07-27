-- CreateEnum
CREATE TYPE "WorkspaceStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "EvidenceType" AS ENUM ('HTML', 'SCREENSHOT', 'IMAGE', 'VIDEO', 'PROFILE', 'POST', 'COMMENT', 'MESSAGE', 'METADATA', 'JSON', 'ATTACHMENT');

-- CreateEnum
CREATE TYPE "AssignmentType" AS ENUM ('USER', 'RUNTIME', 'BROWSER', 'ENGINE');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('ACTIVE', 'RELEASED', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "EngineStatus" AS ENUM ('ONLINE', 'DEGRADED', 'OFFLINE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "EngineType" AS ENUM ('COLLECTOR', 'PROCESSOR', 'AI');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('CREATED', 'QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'RETRYING');

-- CreateEnum
CREATE TYPE "LogLevel" AS ENUM ('DEBUG', 'INFO', 'WARNING', 'ERROR');

-- CreateEnum
CREATE TYPE "HealthStatus" AS ENUM ('HEALTHY', 'DEGRADED', 'UNHEALTHY', 'OFFLINE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ReportExportFormat" AS ENUM ('PDF', 'HTML', 'MARKDOWN', 'JSON', 'CSV', 'DOCX');

-- CreateEnum
CREATE TYPE "SchedulerStatus" AS ENUM ('CREATED', 'SCHEDULED', 'QUEUED', 'RUNNING', 'PAUSED', 'FAILED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SchedulerTriggerType" AS ENUM ('CRON', 'INTERVAL', 'MANUAL', 'WEBHOOK', 'API', 'EVENT', 'IMMEDIATE');

-- CreateEnum
CREATE TYPE "QueuePriority" AS ENUM ('LOWEST', 'LOW', 'NORMAL', 'HIGH', 'HIGHEST');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('OPEN', 'INVESTIGATING', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('ACTIVE', 'ACKNOWLEDGED', 'ESCALATED', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- Preserve the legacy BrowserSession enum until its values are migrated below.
ALTER TYPE "BrowserStatus" RENAME TO "BrowserStatus_legacy";
CREATE TYPE "BrowserStatus" AS ENUM ('AVAILABLE', 'LEASED', 'BUSY', 'FAILED', 'OFFLINE', 'RESTARTING', 'UNKNOWN');

-- AlterEnum
ALTER TYPE "ReportStatus" ADD VALUE 'ARCHIVED';

-- AlterEnum
ALTER TYPE "RuntimeStatus" ADD VALUE 'UNKNOWN';

-- DropIndex
DROP INDEX "BrowserSession_workspaceId_name_key";

-- AlterTable
ALTER TABLE "BrowserSession" ADD COLUMN     "browserId" TEXT,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "investigationId" TEXT,
ADD COLUMN     "leaseExpiresAt" TIMESTAMP(3),
ADD COLUMN     "runtimeId" TEXT,
ADD COLUMN     "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "status_new" "SessionStatus" NOT NULL DEFAULT 'ACTIVE',
ALTER COLUMN "name" DROP NOT NULL,
ALTER COLUMN "targetDomain" DROP NOT NULL;
UPDATE "BrowserSession"
SET "status_new" = CASE
  WHEN "status"::text = 'OFFLINE' THEN 'FAILED'::"SessionStatus"
  ELSE 'ACTIVE'::"SessionStatus"
END;
ALTER TABLE "BrowserSession" DROP COLUMN "status";
ALTER TABLE "BrowserSession" RENAME COLUMN "status_new" TO "status";
DROP TYPE "BrowserStatus_legacy";

-- AlterTable
ALTER TABLE "EngineConfiguration" ADD COLUMN     "engineId" TEXT;

-- AlterTable
ALTER TABLE "EngineCredential" ADD COLUMN     "clientId" TEXT,
ADD COLUMN     "engineId" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Evidence" ADD COLUMN     "checksum" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "workspaceId" TEXT,
ADD COLUMN     "type_new" "EvidenceType";
UPDATE "Evidence" AS evidence
SET "workspaceId" = investigation."workspaceId",
    "type_new" = CASE
      WHEN UPPER(evidence."type") IN ('HTML', 'SCREENSHOT', 'IMAGE', 'VIDEO', 'PROFILE', 'POST', 'COMMENT', 'MESSAGE', 'METADATA', 'JSON', 'ATTACHMENT')
        THEN UPPER(evidence."type")::"EvidenceType"
      ELSE 'JSON'::"EvidenceType"
    END
FROM "Investigation" AS investigation
WHERE investigation."id" = evidence."investigationId";
ALTER TABLE "Evidence" DROP COLUMN "type";
ALTER TABLE "Evidence" RENAME COLUMN "type_new" TO "type";
ALTER TABLE "Evidence" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "Evidence" ALTER COLUMN "type" SET NOT NULL;

-- AlterTable
ALTER TABLE "Investigation" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "InvestigationTimeline" ADD COLUMN     "metadata" JSONB,
ADD COLUMN     "workspaceId" TEXT;
UPDATE "InvestigationTimeline" AS timeline
SET "workspaceId" = investigation."workspaceId"
FROM "Investigation" AS investigation
WHERE investigation."id" = timeline."investigationId";
ALTER TABLE "InvestigationTimeline" ALTER COLUMN "workspaceId" SET NOT NULL;

-- AlterTable
ALTER TABLE "Permission" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Report" ADD COLUMN     "currentVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "investigationId" TEXT,
ADD COLUMN     "publishedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Role" ADD COLUMN     "description" TEXT;

-- AlterTable
ALTER TABLE "Runtime" ADD COLUMN     "code" TEXT,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "endpoint" TEXT,
ADD COLUMN     "version" TEXT;

-- AlterTable
ALTER TABLE "SystemSetting" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "UserWorkspace" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "roleId" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "UserWorkspace" AS membership
SET "roleId" = users."roleId"
FROM "User" AS users
WHERE users."id" = membership."userId";
ALTER TABLE "UserWorkspace" ALTER COLUMN "roleId" SET NOT NULL;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "status" "WorkspaceStatus" NOT NULL DEFAULT 'ACTIVE';

-- CreateTable
CREATE TABLE "UserSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "device" TEXT,
    "browser" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "lastActivity" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefreshToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiKey" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "apiKeyHash" TEXT NOT NULL,
    "scopes" TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspacePreference" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspacePreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceQuota" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "maxUsers" INTEGER NOT NULL DEFAULT 25,
    "maxInvestigations" INTEGER NOT NULL DEFAULT 1000,
    "maxConcurrentJobs" INTEGER NOT NULL DEFAULT 10,
    "maxBrowsers" INTEGER NOT NULL DEFAULT 10,
    "maxStorageBytes" BIGINT NOT NULL DEFAULT 10737418240,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceQuota_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvestigationAssignment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "type" "AssignmentType" NOT NULL,
    "assigneeId" TEXT NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvestigationAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvestigationAttachment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvestigationAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvestigationTag" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvestigationTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvestigationNote" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvestigationNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RuntimeHeartbeat" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "runtimeId" TEXT NOT NULL,
    "status" "HealthStatus" NOT NULL,
    "latencyMs" INTEGER,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RuntimeHeartbeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RuntimeMetric" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "runtimeId" TEXT NOT NULL,
    "cpuPercent" DOUBLE PRECISION,
    "memoryPercent" DOUBLE PRECISION,
    "activeJobs" INTEGER,
    "queueSize" INTEGER,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RuntimeMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RuntimeJob" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "runtimeId" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'CREATED',
    "input" JSONB NOT NULL,
    "output" JSONB,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RuntimeJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RuntimeLog" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "runtimeId" TEXT NOT NULL,
    "level" "LogLevel" NOT NULL,
    "message" TEXT NOT NULL,
    "context" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RuntimeLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RuntimeConfiguration" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "runtimeId" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RuntimeConfiguration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Browser" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "runtimeId" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT,
    "platform" TEXT NOT NULL,
    "status" "BrowserStatus" NOT NULL DEFAULT 'UNKNOWN',
    "health" "HealthStatus" NOT NULL DEFAULT 'UNKNOWN',
    "currentOwner" TEXT,
    "lastHeartbeat" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Browser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrowserHeartbeat" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "browserId" TEXT NOT NULL,
    "status" "HealthStatus" NOT NULL,
    "latencyMs" INTEGER,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrowserHeartbeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrowserMetric" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "browserId" TEXT NOT NULL,
    "cpuPercent" DOUBLE PRECISION,
    "memoryPercent" DOUBLE PRECISION,
    "activeSessions" INTEGER,
    "restartCount" INTEGER,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrowserMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrowserLog" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "browserId" TEXT NOT NULL,
    "level" "LogLevel" NOT NULL,
    "message" TEXT NOT NULL,
    "context" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrowserLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrowserConfiguration" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "browserId" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrowserConfiguration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Engine" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "type" "EngineType" NOT NULL,
    "endpoint" TEXT NOT NULL,
    "healthEndpoint" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "capabilities" JSONB NOT NULL,
    "status" "EngineStatus" NOT NULL DEFAULT 'UNKNOWN',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastHeartbeat" TIMESTAMP(3),
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Engine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EngineHeartbeat" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "engineId" TEXT NOT NULL,
    "status" "HealthStatus" NOT NULL,
    "latencyMs" INTEGER,
    "activeJobs" INTEGER,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EngineHeartbeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EngineMetric" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "engineId" TEXT NOT NULL,
    "cpuPercent" DOUBLE PRECISION,
    "memoryPercent" DOUBLE PRECISION,
    "activeJobs" INTEGER,
    "queueSize" INTEGER,
    "successRate" DOUBLE PRECISION,
    "failedJobs" INTEGER,
    "averageResponseTimeMs" DOUBLE PRECISION,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EngineMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EngineJob" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "engineId" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "externalJobId" TEXT,
    "status" "JobStatus" NOT NULL DEFAULT 'CREATED',
    "target" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "output" JSONB,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EngineJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EngineLog" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "engineId" TEXT NOT NULL,
    "level" "LogLevel" NOT NULL,
    "message" TEXT NOT NULL,
    "context" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EngineLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportVersion" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "authorId" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "changeSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportApproval" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "comment" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportComment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportAttachment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportTemplate" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "structure" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportExportHistory" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "exportedBy" TEXT NOT NULL,
    "format" "ReportExportFormat" NOT NULL,
    "storageKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportExportHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Scheduler" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "triggerType" "SchedulerTriggerType" NOT NULL,
    "cronExpression" TEXT,
    "intervalSeconds" INTEGER,
    "priority" "QueuePriority" NOT NULL DEFAULT 'NORMAL',
    "status" "SchedulerStatus" NOT NULL DEFAULT 'CREATED',
    "maxRetries" INTEGER NOT NULL DEFAULT 3,
    "retryDelaySeconds" INTEGER NOT NULL DEFAULT 30,
    "nextRunAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "configuration" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Scheduler_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerHistory" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "schedulerId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "status" "SchedulerStatus" NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchedulerHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerExecution" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "schedulerId" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "runtimeId" TEXT,
    "browserId" TEXT,
    "engineId" TEXT,
    "status" "JobStatus" NOT NULL DEFAULT 'CREATED',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerExecution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulerQueue" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "schedulerId" TEXT NOT NULL,
    "priority" "QueuePriority" NOT NULL DEFAULT 'NORMAL',
    "status" "JobStatus" NOT NULL DEFAULT 'QUEUED',
    "payload" JSONB NOT NULL,
    "lockedBy" TEXT,
    "lockedAt" TIMESTAMP(3),
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerQueue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HealthCheck" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "service" TEXT NOT NULL,
    "status" "HealthStatus" NOT NULL,
    "latencyMs" INTEGER,
    "message" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HealthCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemMetric" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "source" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "unit" TEXT,
    "labels" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SystemMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceStatus" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "service" TEXT NOT NULL,
    "status" "HealthStatus" NOT NULL,
    "endpoint" TEXT,
    "lastHeartbeat" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceStatus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Incident" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "severity" "AlertSeverity" NOT NULL,
    "status" "IncidentStatus" NOT NULL DEFAULT 'OPEN',
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Incident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "investigationId" TEXT,
    "incidentId" TEXT,
    "ruleId" TEXT,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "severity" "AlertSeverity" NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'ACTIVE',
    "acknowledgedById" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertRule" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "name" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "operator" TEXT NOT NULL,
    "threshold" DOUBLE PRECISION,
    "severity" "AlertSeverity" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "escalationMins" INTEGER[] DEFAULT ARRAY[5, 15, 30]::INTEGER[],
    "configuration" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlertRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertHistory" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "alertId" TEXT NOT NULL,
    "status" "AlertStatus" NOT NULL,
    "event" TEXT NOT NULL,
    "detail" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlertHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "alertId" TEXT NOT NULL,
    "channelId" TEXT,
    "destination" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationChannel" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "configuration" JSONB NOT NULL,
    "credentialHash" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertEscalation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT,
    "alertId" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "targetRole" TEXT NOT NULL,
    "escalatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlertEscalation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditAttachment" (
    "id" TEXT NOT NULL,
    "auditLogId" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeatureFlag" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "configuration" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationSetting" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "isSecret" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_InvestigationToInvestigationTag" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_InvestigationToInvestigationTag_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "UserSession_userId_expiresAt_idx" ON "UserSession"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "UserSession_workspaceId_idx" ON "UserSession"("workspaceId");

-- CreateIndex
CREATE INDEX "UserSession_revokedAt_idx" ON "UserSession"("revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_sessionId_key" ON "RefreshToken"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");

-- CreateIndex
CREATE INDEX "RefreshToken_userId_expiresAt_idx" ON "RefreshToken"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "RefreshToken_revokedAt_idx" ON "RefreshToken"("revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ApiKey_apiKeyHash_key" ON "ApiKey"("apiKeyHash");

-- CreateIndex
CREATE INDEX "ApiKey_workspaceId_isActive_idx" ON "ApiKey"("workspaceId", "isActive");

-- CreateIndex
CREATE INDEX "ApiKey_userId_idx" ON "ApiKey"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiKey_workspaceId_name_key" ON "ApiKey"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "WorkspacePreference_workspaceId_idx" ON "WorkspacePreference"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspacePreference_workspaceId_key_key" ON "WorkspacePreference"("workspaceId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceQuota_workspaceId_key" ON "WorkspaceQuota"("workspaceId");

-- CreateIndex
CREATE INDEX "InvestigationAssignment_workspaceId_idx" ON "InvestigationAssignment"("workspaceId");

-- CreateIndex
CREATE INDEX "InvestigationAssignment_userId_idx" ON "InvestigationAssignment"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "InvestigationAssignment_investigationId_type_assigneeId_key" ON "InvestigationAssignment"("investigationId", "type", "assigneeId");

-- CreateIndex
CREATE INDEX "InvestigationAttachment_workspaceId_createdAt_idx" ON "InvestigationAttachment"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "InvestigationAttachment_investigationId_idx" ON "InvestigationAttachment"("investigationId");

-- CreateIndex
CREATE INDEX "InvestigationTag_workspaceId_idx" ON "InvestigationTag"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "InvestigationTag_workspaceId_name_key" ON "InvestigationTag"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "InvestigationNote_workspaceId_createdAt_idx" ON "InvestigationNote"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "InvestigationNote_investigationId_idx" ON "InvestigationNote"("investigationId");

-- CreateIndex
CREATE INDEX "RuntimeHeartbeat_workspaceId_createdAt_idx" ON "RuntimeHeartbeat"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "RuntimeHeartbeat_runtimeId_createdAt_idx" ON "RuntimeHeartbeat"("runtimeId", "createdAt");

-- CreateIndex
CREATE INDEX "RuntimeMetric_workspaceId_createdAt_idx" ON "RuntimeMetric"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "RuntimeMetric_runtimeId_createdAt_idx" ON "RuntimeMetric"("runtimeId", "createdAt");

-- CreateIndex
CREATE INDEX "RuntimeJob_workspaceId_status_idx" ON "RuntimeJob"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "RuntimeJob_runtimeId_status_idx" ON "RuntimeJob"("runtimeId", "status");

-- CreateIndex
CREATE INDEX "RuntimeJob_investigationId_idx" ON "RuntimeJob"("investigationId");

-- CreateIndex
CREATE INDEX "RuntimeLog_workspaceId_createdAt_idx" ON "RuntimeLog"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "RuntimeLog_runtimeId_createdAt_idx" ON "RuntimeLog"("runtimeId", "createdAt");

-- CreateIndex
CREATE INDEX "RuntimeLog_level_idx" ON "RuntimeLog"("level");

-- CreateIndex
CREATE UNIQUE INDEX "RuntimeConfiguration_runtimeId_key" ON "RuntimeConfiguration"("runtimeId");

-- CreateIndex
CREATE INDEX "RuntimeConfiguration_workspaceId_idx" ON "RuntimeConfiguration"("workspaceId");

-- CreateIndex
CREATE INDEX "Browser_workspaceId_status_idx" ON "Browser"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Browser_runtimeId_idx" ON "Browser"("runtimeId");

-- CreateIndex
CREATE INDEX "Browser_lastHeartbeat_idx" ON "Browser"("lastHeartbeat");

-- CreateIndex
CREATE INDEX "Browser_deletedAt_idx" ON "Browser"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Browser_workspaceId_code_key" ON "Browser"("workspaceId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Browser_workspaceId_name_key" ON "Browser"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "BrowserHeartbeat_workspaceId_createdAt_idx" ON "BrowserHeartbeat"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "BrowserHeartbeat_browserId_createdAt_idx" ON "BrowserHeartbeat"("browserId", "createdAt");

-- CreateIndex
CREATE INDEX "BrowserMetric_workspaceId_createdAt_idx" ON "BrowserMetric"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "BrowserMetric_browserId_createdAt_idx" ON "BrowserMetric"("browserId", "createdAt");

-- CreateIndex
CREATE INDEX "BrowserLog_workspaceId_createdAt_idx" ON "BrowserLog"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "BrowserLog_browserId_createdAt_idx" ON "BrowserLog"("browserId", "createdAt");

-- CreateIndex
CREATE INDEX "BrowserLog_level_idx" ON "BrowserLog"("level");

-- CreateIndex
CREATE UNIQUE INDEX "BrowserConfiguration_browserId_key" ON "BrowserConfiguration"("browserId");

-- CreateIndex
CREATE INDEX "BrowserConfiguration_workspaceId_idx" ON "BrowserConfiguration"("workspaceId");

-- CreateIndex
CREATE INDEX "Engine_workspaceId_status_idx" ON "Engine"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Engine_lastHeartbeat_idx" ON "Engine"("lastHeartbeat");

-- CreateIndex
CREATE INDEX "Engine_deletedAt_idx" ON "Engine"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Engine_workspaceId_code_key" ON "Engine"("workspaceId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Engine_workspaceId_platform_key" ON "Engine"("workspaceId", "platform");

-- CreateIndex
CREATE INDEX "EngineHeartbeat_workspaceId_createdAt_idx" ON "EngineHeartbeat"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "EngineHeartbeat_engineId_createdAt_idx" ON "EngineHeartbeat"("engineId", "createdAt");

-- CreateIndex
CREATE INDEX "EngineMetric_workspaceId_createdAt_idx" ON "EngineMetric"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "EngineMetric_engineId_createdAt_idx" ON "EngineMetric"("engineId", "createdAt");

-- CreateIndex
CREATE INDEX "EngineJob_workspaceId_status_idx" ON "EngineJob"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "EngineJob_investigationId_idx" ON "EngineJob"("investigationId");

-- CreateIndex
CREATE UNIQUE INDEX "EngineJob_engineId_externalJobId_key" ON "EngineJob"("engineId", "externalJobId");

-- CreateIndex
CREATE INDEX "EngineLog_workspaceId_createdAt_idx" ON "EngineLog"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "EngineLog_engineId_createdAt_idx" ON "EngineLog"("engineId", "createdAt");

-- CreateIndex
CREATE INDEX "EngineLog_level_idx" ON "EngineLog"("level");

-- CreateIndex
CREATE INDEX "ReportVersion_workspaceId_createdAt_idx" ON "ReportVersion"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "ReportVersion_authorId_idx" ON "ReportVersion"("authorId");

-- CreateIndex
CREATE UNIQUE INDEX "ReportVersion_reportId_version_key" ON "ReportVersion"("reportId", "version");

-- CreateIndex
CREATE INDEX "ReportApproval_workspaceId_status_idx" ON "ReportApproval"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "ReportApproval_reportId_idx" ON "ReportApproval"("reportId");

-- CreateIndex
CREATE INDEX "ReportComment_workspaceId_createdAt_idx" ON "ReportComment"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "ReportComment_reportId_idx" ON "ReportComment"("reportId");

-- CreateIndex
CREATE INDEX "ReportAttachment_workspaceId_createdAt_idx" ON "ReportAttachment"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "ReportAttachment_reportId_idx" ON "ReportAttachment"("reportId");

-- CreateIndex
CREATE INDEX "ReportTemplate_workspaceId_idx" ON "ReportTemplate"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ReportTemplate_workspaceId_name_key" ON "ReportTemplate"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "ReportExportHistory_workspaceId_createdAt_idx" ON "ReportExportHistory"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "ReportExportHistory_reportId_idx" ON "ReportExportHistory"("reportId");

-- CreateIndex
CREATE INDEX "Scheduler_workspaceId_status_idx" ON "Scheduler"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Scheduler_investigationId_idx" ON "Scheduler"("investigationId");

-- CreateIndex
CREATE INDEX "Scheduler_nextRunAt_idx" ON "Scheduler"("nextRunAt");

-- CreateIndex
CREATE INDEX "Scheduler_deletedAt_idx" ON "Scheduler"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Scheduler_workspaceId_name_key" ON "Scheduler"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "SchedulerHistory_workspaceId_createdAt_idx" ON "SchedulerHistory"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "SchedulerHistory_schedulerId_createdAt_idx" ON "SchedulerHistory"("schedulerId", "createdAt");

-- CreateIndex
CREATE INDEX "SchedulerExecution_workspaceId_status_idx" ON "SchedulerExecution"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "SchedulerExecution_schedulerId_createdAt_idx" ON "SchedulerExecution"("schedulerId", "createdAt");

-- CreateIndex
CREATE INDEX "SchedulerExecution_investigationId_idx" ON "SchedulerExecution"("investigationId");

-- CreateIndex
CREATE INDEX "SchedulerQueue_workspaceId_status_priority_idx" ON "SchedulerQueue"("workspaceId", "status", "priority");

-- CreateIndex
CREATE INDEX "SchedulerQueue_schedulerId_idx" ON "SchedulerQueue"("schedulerId");

-- CreateIndex
CREATE INDEX "SchedulerQueue_availableAt_idx" ON "SchedulerQueue"("availableAt");

-- CreateIndex
CREATE INDEX "HealthCheck_workspaceId_createdAt_idx" ON "HealthCheck"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "HealthCheck_service_createdAt_idx" ON "HealthCheck"("service", "createdAt");

-- CreateIndex
CREATE INDEX "HealthCheck_status_idx" ON "HealthCheck"("status");

-- CreateIndex
CREATE INDEX "SystemMetric_workspaceId_createdAt_idx" ON "SystemMetric"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "SystemMetric_source_name_createdAt_idx" ON "SystemMetric"("source", "name", "createdAt");

-- CreateIndex
CREATE INDEX "ServiceStatus_status_idx" ON "ServiceStatus"("status");

-- CreateIndex
CREATE INDEX "ServiceStatus_lastHeartbeat_idx" ON "ServiceStatus"("lastHeartbeat");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceStatus_workspaceId_service_key" ON "ServiceStatus"("workspaceId", "service");

-- CreateIndex
CREATE INDEX "Incident_workspaceId_status_idx" ON "Incident"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Incident_severity_detectedAt_idx" ON "Incident"("severity", "detectedAt");

-- CreateIndex
CREATE INDEX "Alert_workspaceId_status_idx" ON "Alert"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Alert_severity_createdAt_idx" ON "Alert"("severity", "createdAt");

-- CreateIndex
CREATE INDEX "Alert_investigationId_idx" ON "Alert"("investigationId");

-- CreateIndex
CREATE INDEX "Alert_deletedAt_idx" ON "Alert"("deletedAt");

-- CreateIndex
CREATE INDEX "AlertRule_workspaceId_enabled_idx" ON "AlertRule"("workspaceId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "AlertRule_workspaceId_name_key" ON "AlertRule"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "AlertHistory_workspaceId_createdAt_idx" ON "AlertHistory"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "AlertHistory_alertId_createdAt_idx" ON "AlertHistory"("alertId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_workspaceId_status_idx" ON "Notification"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Notification_alertId_idx" ON "Notification"("alertId");

-- CreateIndex
CREATE INDEX "NotificationChannel_workspaceId_enabled_idx" ON "NotificationChannel"("workspaceId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationChannel_workspaceId_name_key" ON "NotificationChannel"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "AlertEscalation_workspaceId_createdAt_idx" ON "AlertEscalation"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AlertEscalation_alertId_level_key" ON "AlertEscalation"("alertId", "level");

-- CreateIndex
CREATE INDEX "AuditAttachment_auditLogId_idx" ON "AuditAttachment"("auditLogId");

-- CreateIndex
CREATE INDEX "AuditAttachment_createdAt_idx" ON "AuditAttachment"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FeatureFlag_key_key" ON "FeatureFlag"("key");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationSetting_key_key" ON "ApplicationSetting"("key");

-- CreateIndex
CREATE INDEX "_InvestigationToInvestigationTag_B_index" ON "_InvestigationToInvestigationTag"("B");

-- CreateIndex
CREATE INDEX "AuditLog_action_idx" ON "AuditLog"("action");

-- CreateIndex
CREATE INDEX "BrowserSession_workspaceId_status_idx" ON "BrowserSession"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "BrowserSession_browserId_status_idx" ON "BrowserSession"("browserId", "status");

-- CreateIndex
CREATE INDEX "BrowserSession_investigationId_idx" ON "BrowserSession"("investigationId");

-- CreateIndex
CREATE INDEX "BrowserSession_leaseExpiresAt_idx" ON "BrowserSession"("leaseExpiresAt");

-- CreateIndex
CREATE INDEX "EngineConfiguration_workspaceId_idx" ON "EngineConfiguration"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "EngineConfiguration_engineId_key" ON "EngineConfiguration"("engineId");

-- CreateIndex
CREATE UNIQUE INDEX "EngineCredential_clientId_key" ON "EngineCredential"("clientId");

-- CreateIndex
CREATE INDEX "EngineCredential_engineId_idx" ON "EngineCredential"("engineId");

-- CreateIndex
CREATE INDEX "EngineCredential_expiresAt_idx" ON "EngineCredential"("expiresAt");

-- CreateIndex
CREATE INDEX "Evidence_workspaceId_createdAt_idx" ON "Evidence"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "Evidence_type_idx" ON "Evidence"("type");

-- CreateIndex
CREATE INDEX "Investigation_workspaceId_status_idx" ON "Investigation"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Investigation_createdBy_idx" ON "Investigation"("createdBy");

-- CreateIndex
CREATE INDEX "Investigation_deletedAt_idx" ON "Investigation"("deletedAt");

-- CreateIndex
CREATE INDEX "InvestigationTimeline_workspaceId_createdAt_idx" ON "InvestigationTimeline"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "Report_workspaceId_status_idx" ON "Report"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Report_investigationId_idx" ON "Report"("investigationId");

-- CreateIndex
CREATE INDEX "Report_deletedAt_idx" ON "Report"("deletedAt");

-- CreateIndex
CREATE INDEX "RolePermission_permissionId_idx" ON "RolePermission"("permissionId");

-- CreateIndex
CREATE INDEX "Runtime_lastHeartbeat_idx" ON "Runtime"("lastHeartbeat");

-- CreateIndex
CREATE INDEX "Runtime_deletedAt_idx" ON "Runtime"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Runtime_workspaceId_code_key" ON "Runtime"("workspaceId", "code");

-- CreateIndex
CREATE INDEX "SystemSetting_workspaceId_idx" ON "SystemSetting"("workspaceId");

-- CreateIndex
CREATE INDEX "User_active_idx" ON "User"("active");

-- CreateIndex
CREATE INDEX "User_deletedAt_idx" ON "User"("deletedAt");

-- CreateIndex
CREATE INDEX "UserWorkspace_roleId_idx" ON "UserWorkspace"("roleId");

-- CreateIndex
CREATE INDEX "Workspace_status_idx" ON "Workspace"("status");

-- CreateIndex
CREATE INDEX "Workspace_deletedAt_idx" ON "Workspace"("deletedAt");

-- AddForeignKey
ALTER TABLE "UserSession" ADD CONSTRAINT "UserSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSession" ADD CONSTRAINT "UserSession_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "UserSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserWorkspace" ADD CONSTRAINT "UserWorkspace_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspacePreference" ADD CONSTRAINT "WorkspacePreference_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceQuota" ADD CONSTRAINT "WorkspaceQuota_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestigationAssignment" ADD CONSTRAINT "InvestigationAssignment_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestigationAssignment" ADD CONSTRAINT "InvestigationAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestigationAttachment" ADD CONSTRAINT "InvestigationAttachment_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestigationAttachment" ADD CONSTRAINT "InvestigationAttachment_uploadedBy_fkey" FOREIGN KEY ("uploadedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestigationTag" ADD CONSTRAINT "InvestigationTag_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestigationNote" ADD CONSTRAINT "InvestigationNote_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestigationNote" ADD CONSTRAINT "InvestigationNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuntimeHeartbeat" ADD CONSTRAINT "RuntimeHeartbeat_runtimeId_fkey" FOREIGN KEY ("runtimeId") REFERENCES "Runtime"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuntimeMetric" ADD CONSTRAINT "RuntimeMetric_runtimeId_fkey" FOREIGN KEY ("runtimeId") REFERENCES "Runtime"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuntimeJob" ADD CONSTRAINT "RuntimeJob_runtimeId_fkey" FOREIGN KEY ("runtimeId") REFERENCES "Runtime"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuntimeJob" ADD CONSTRAINT "RuntimeJob_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuntimeLog" ADD CONSTRAINT "RuntimeLog_runtimeId_fkey" FOREIGN KEY ("runtimeId") REFERENCES "Runtime"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RuntimeConfiguration" ADD CONSTRAINT "RuntimeConfiguration_runtimeId_fkey" FOREIGN KEY ("runtimeId") REFERENCES "Runtime"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Browser" ADD CONSTRAINT "Browser_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Browser" ADD CONSTRAINT "Browser_runtimeId_fkey" FOREIGN KEY ("runtimeId") REFERENCES "Runtime"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrowserSession" ADD CONSTRAINT "BrowserSession_browserId_fkey" FOREIGN KEY ("browserId") REFERENCES "Browser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrowserSession" ADD CONSTRAINT "BrowserSession_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrowserHeartbeat" ADD CONSTRAINT "BrowserHeartbeat_browserId_fkey" FOREIGN KEY ("browserId") REFERENCES "Browser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrowserMetric" ADD CONSTRAINT "BrowserMetric_browserId_fkey" FOREIGN KEY ("browserId") REFERENCES "Browser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrowserLog" ADD CONSTRAINT "BrowserLog_browserId_fkey" FOREIGN KEY ("browserId") REFERENCES "Browser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrowserConfiguration" ADD CONSTRAINT "BrowserConfiguration_browserId_fkey" FOREIGN KEY ("browserId") REFERENCES "Browser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Engine" ADD CONSTRAINT "Engine_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EngineConfiguration" ADD CONSTRAINT "EngineConfiguration_engineId_fkey" FOREIGN KEY ("engineId") REFERENCES "Engine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EngineCredential" ADD CONSTRAINT "EngineCredential_engineId_fkey" FOREIGN KEY ("engineId") REFERENCES "Engine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EngineHeartbeat" ADD CONSTRAINT "EngineHeartbeat_engineId_fkey" FOREIGN KEY ("engineId") REFERENCES "Engine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EngineMetric" ADD CONSTRAINT "EngineMetric_engineId_fkey" FOREIGN KEY ("engineId") REFERENCES "Engine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EngineJob" ADD CONSTRAINT "EngineJob_engineId_fkey" FOREIGN KEY ("engineId") REFERENCES "Engine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EngineJob" ADD CONSTRAINT "EngineJob_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EngineLog" ADD CONSTRAINT "EngineLog_engineId_fkey" FOREIGN KEY ("engineId") REFERENCES "Engine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportVersion" ADD CONSTRAINT "ReportVersion_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportVersion" ADD CONSTRAINT "ReportVersion_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportApproval" ADD CONSTRAINT "ReportApproval_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportApproval" ADD CONSTRAINT "ReportApproval_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportComment" ADD CONSTRAINT "ReportComment_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportComment" ADD CONSTRAINT "ReportComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportAttachment" ADD CONSTRAINT "ReportAttachment_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportAttachment" ADD CONSTRAINT "ReportAttachment_uploadedBy_fkey" FOREIGN KEY ("uploadedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportTemplate" ADD CONSTRAINT "ReportTemplate_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportExportHistory" ADD CONSTRAINT "ReportExportHistory_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportExportHistory" ADD CONSTRAINT "ReportExportHistory_exportedBy_fkey" FOREIGN KEY ("exportedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scheduler" ADD CONSTRAINT "Scheduler_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scheduler" ADD CONSTRAINT "Scheduler_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerHistory" ADD CONSTRAINT "SchedulerHistory_schedulerId_fkey" FOREIGN KEY ("schedulerId") REFERENCES "Scheduler"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerExecution" ADD CONSTRAINT "SchedulerExecution_schedulerId_fkey" FOREIGN KEY ("schedulerId") REFERENCES "Scheduler"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerExecution" ADD CONSTRAINT "SchedulerExecution_runtimeId_fkey" FOREIGN KEY ("runtimeId") REFERENCES "Runtime"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerExecution" ADD CONSTRAINT "SchedulerExecution_browserId_fkey" FOREIGN KEY ("browserId") REFERENCES "Browser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerExecution" ADD CONSTRAINT "SchedulerExecution_engineId_fkey" FOREIGN KEY ("engineId") REFERENCES "Engine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerQueue" ADD CONSTRAINT "SchedulerQueue_schedulerId_fkey" FOREIGN KEY ("schedulerId") REFERENCES "Scheduler"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthCheck" ADD CONSTRAINT "HealthCheck_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SystemMetric" ADD CONSTRAINT "SystemMetric_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceStatus" ADD CONSTRAINT "ServiceStatus_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Incident" ADD CONSTRAINT "Incident_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "AlertRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertRule" ADD CONSTRAINT "AlertRule_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertHistory" ADD CONSTRAINT "AlertHistory_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "Alert"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "Alert"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "NotificationChannel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationChannel" ADD CONSTRAINT "NotificationChannel_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertEscalation" ADD CONSTRAINT "AlertEscalation_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "Alert"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditAttachment" ADD CONSTRAINT "AuditAttachment_auditLogId_fkey" FOREIGN KEY ("auditLogId") REFERENCES "AuditLog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditAttachment" ADD CONSTRAINT "AuditAttachment_uploadedBy_fkey" FOREIGN KEY ("uploadedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_InvestigationToInvestigationTag" ADD CONSTRAINT "_InvestigationToInvestigationTag_A_fkey" FOREIGN KEY ("A") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_InvestigationToInvestigationTag" ADD CONSTRAINT "_InvestigationToInvestigationTag_B_fkey" FOREIGN KEY ("B") REFERENCES "InvestigationTag"("id") ON DELETE CASCADE ON UPDATE CASCADE;
