ALTER TABLE "DatasetKeyword"
  ADD COLUMN "pausedAt" TIMESTAMP(3),
  ADD COLUMN "pausedBy" TEXT,
  ADD COLUMN "pauseReason" TEXT,
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD COLUMN "deletedBy" TEXT;

-- Normalize legacy rows. Previously PAUSED could coexist with active=true,
-- allowing the priority synchronizer to silently reactivate the keyword.
UPDATE "DatasetKeyword"
SET
  "active" = false,
  "status" = 'PAUSED',
  "pausedAt" = COALESCE("pausedAt", "updatedAt"),
  "pauseReason" = COALESCE("pauseReason", 'legacy')
WHERE "active" = false OR "status" = 'PAUSED';

DROP INDEX IF EXISTS "DatasetKeyword_workspaceId_active_status_nextCrawlAt_idx";
CREATE INDEX "DatasetKeyword_workspaceId_deletedAt_active_status_nextCrawlAt_idx"
  ON "DatasetKeyword"("workspaceId", "deletedAt", "active", "status", "nextCrawlAt");
