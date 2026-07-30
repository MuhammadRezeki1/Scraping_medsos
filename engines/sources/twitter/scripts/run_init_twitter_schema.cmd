@echo off
REM ============================================================
REM Run Twitter Actor Engine Schema into Docker PostgreSQL
REM Container: aimos-postgres
REM Database : twitter
REM User     : postgres
REM ============================================================

cd /d %~dp0\..

echo.
echo [1/4] Checking Docker container...
docker ps --filter "name=aimos-postgres"

echo.
echo [2/4] Copying SQL file into container...
docker cp db\init_twitter_actor_schema.sql aimos-postgres:/tmp/init_twitter_actor_schema.sql

echo.
echo [3/4] Running schema migration into database twitter...
docker exec -it aimos-postgres psql -U postgres -d twitter -f /tmp/init_twitter_actor_schema.sql

echo.
echo [4/4] Verifying twitter tables...
docker exec -it aimos-postgres psql -U postgres -d twitter -c "\dt public.twitter_*"

echo.
echo Done.
pause
