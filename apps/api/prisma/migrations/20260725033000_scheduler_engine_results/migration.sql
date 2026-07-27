ALTER TABLE "EngineJob"
ADD COLUMN "schedulerExecutionId" TEXT;

CREATE INDEX "EngineJob_schedulerExecutionId_idx"
ON "EngineJob"("schedulerExecutionId");

ALTER TABLE "EngineJob"
ADD CONSTRAINT "EngineJob_schedulerExecutionId_fkey"
FOREIGN KEY ("schedulerExecutionId")
REFERENCES "SchedulerExecution"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;
