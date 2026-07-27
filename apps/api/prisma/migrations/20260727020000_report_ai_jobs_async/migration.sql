CREATE TYPE "ReportAiJobType" AS ENUM ('ANALYSIS', 'INTELLIGENCE');

CREATE TYPE "ReportAiJobStatus" AS ENUM ('PROCESSING', 'COMPLETED', 'FAILED');

CREATE TABLE "ReportAiJob" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "ReportAiJobType" NOT NULL,
    "status" "ReportAiJobStatus" NOT NULL DEFAULT 'PROCESSING',
    "input" JSONB NOT NULL,
    "result" JSONB,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportAiJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ReportAiJob_workspaceId_status_idx"
ON "ReportAiJob"("workspaceId", "status");

CREATE INDEX "ReportAiJob_userId_createdAt_idx"
ON "ReportAiJob"("userId", "createdAt");

CREATE INDEX "ReportAiJob_createdAt_idx"
ON "ReportAiJob"("createdAt");
