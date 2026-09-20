-- Consolidate the retired operational roles into Analyst before deleting the
-- role definitions. Administrator and Analyst remain the only system roles.
DO $$
DECLARE
  analyst_role_id TEXT;
BEGIN
  SELECT "id" INTO analyst_role_id
  FROM "Role"
  WHERE "name" = 'Analyst';

  IF analyst_role_id IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM "Role" WHERE LOWER("name") IN ('owner', 'operator', 'viewer')
    ) THEN
      RAISE EXCEPTION 'Analyst role is required before retiring legacy roles';
    END IF;

    -- A fresh database has no roles until the idempotent seed runs after all
    -- migrations. There is nothing to retire in that state.
    RETURN;
  END IF;

  UPDATE "UserWorkspace"
  SET "roleId" = analyst_role_id
  WHERE "roleId" IN (
    SELECT "id" FROM "Role" WHERE LOWER("name") IN ('owner', 'operator', 'viewer')
  );

  UPDATE "User"
  SET "roleId" = analyst_role_id, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "roleId" IN (
    SELECT "id" FROM "Role" WHERE LOWER("name") IN ('owner', 'operator', 'viewer')
  );

  DELETE FROM "Role"
  WHERE LOWER("name") IN ('owner', 'operator', 'viewer');
END $$;
