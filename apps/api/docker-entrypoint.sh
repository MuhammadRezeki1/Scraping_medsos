#!/bin/sh

set -u

log() {
  printf '%s %s\n' "[api-entrypoint]" "$*"
}

fail() {
  log "ERROR: $*"
  exit 1
}

run_migrations=$(printf '%s' "${RUN_MIGRATIONS:-false}" | tr '[:upper:]' '[:lower:]')

log "Container initialization started."
log "RUN_MIGRATIONS=${run_migrations}"

case "$run_migrations" in
  false)
    log "Database migration and seed skipped (RUN_MIGRATIONS=false)."
    ;;
  true)
    log "Waiting for the database to accept connections..."
    attempt=1
    max_attempts=60
    while ! printf 'SELECT 1;\n' | pnpm --filter api exec prisma db execute --stdin --schema prisma/schema.prisma >/dev/null 2>&1; do
      if [ "$attempt" -ge "$max_attempts" ]; then
        fail "Database was not ready after ${max_attempts} attempts."
      fi
      log "Database is not ready yet (attempt ${attempt}/${max_attempts}); retrying in 2 seconds."
      attempt=$((attempt + 1))
      sleep 2
    done

    log "Database is ready; applying pending migrations."
    pnpm --filter api db:deploy || fail "Database migration failed; application startup aborted."

    log "Migrations completed; running the idempotent database seed."
    pnpm --filter api db:seed || fail "Database seed failed; application startup aborted."
    log "Database migration and seed completed successfully."
    ;;
  *)
    fail "RUN_MIGRATIONS must be 'true' or 'false' (case-insensitive); received an invalid value."
    ;;
esac

log "Starting application command."
exec "$@"
