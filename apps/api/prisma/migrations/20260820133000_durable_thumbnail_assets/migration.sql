CREATE TABLE IF NOT EXISTS "ThumbnailAsset" (
  "hash" TEXT NOT NULL,
  "extension" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "content" BYTEA NOT NULL,
  "sourceUrl" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ThumbnailAsset_pkey" PRIMARY KEY ("hash")
);

CREATE INDEX IF NOT EXISTS "ThumbnailAsset_updatedAt_idx" ON "ThumbnailAsset"("updatedAt");
