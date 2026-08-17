-- Preserve historical ownership and audit relations while removing access for
-- roles that are no longer allowed to sign in. Administrator and Analyst are
-- the only active seeded user roles after this migration.

DELETE FROM "RefreshToken"
WHERE "userId" IN (
  SELECT "User"."id"
  FROM "User"
  INNER JOIN "Role" ON "Role"."id" = "User"."roleId"
  WHERE "Role"."name" IN ('Owner', 'Operator', 'Viewer')
);

DELETE FROM "UserSession"
WHERE "userId" IN (
  SELECT "User"."id"
  FROM "User"
  INNER JOIN "Role" ON "Role"."id" = "User"."roleId"
  WHERE "Role"."name" IN ('Owner', 'Operator', 'Viewer')
);

DELETE FROM "PasswordResetToken"
WHERE "userId" IN (
  SELECT "User"."id"
  FROM "User"
  INNER JOIN "Role" ON "Role"."id" = "User"."roleId"
  WHERE "Role"."name" IN ('Owner', 'Operator', 'Viewer')
);

UPDATE "ApiKey"
SET
  "isActive" = FALSE,
  "revokedAt" = COALESCE("revokedAt", CURRENT_TIMESTAMP)
WHERE "userId" IN (
  SELECT "User"."id"
  FROM "User"
  INNER JOIN "Role" ON "Role"."id" = "User"."roleId"
  WHERE "Role"."name" IN ('Owner', 'Operator', 'Viewer')
);

DELETE FROM "UserWorkspace"
WHERE "userId" IN (
  SELECT "User"."id"
  FROM "User"
  INNER JOIN "Role" ON "Role"."id" = "User"."roleId"
  WHERE "Role"."name" IN ('Owner', 'Operator', 'Viewer')
);

UPDATE "User"
SET
  "active" = FALSE,
  "deletedAt" = COALESCE("deletedAt", CURRENT_TIMESTAMP),
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "roleId" IN (
  SELECT "id"
  FROM "Role"
  WHERE "name" IN ('Owner', 'Operator', 'Viewer')
);
