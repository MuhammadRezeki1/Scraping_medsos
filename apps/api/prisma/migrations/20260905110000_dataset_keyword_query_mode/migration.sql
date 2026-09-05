ALTER TABLE "DatasetKeyword"
ADD COLUMN "queryMode" TEXT NOT NULL DEFAULT 'single';

-- Preserve the closest equivalent of the previous queue behavior.
UPDATE "DatasetKeyword"
SET "queryMode" = CASE
  WHEN "relevanceMode" = 'strict' THEN 'all_terms'
  ELSE 'single'
END;
