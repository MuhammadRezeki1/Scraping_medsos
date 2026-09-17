#!/bin/sh
set -eu

display_number="${DISPLAY#:}"
display_number="${display_number:-99}"
display_socket="/tmp/.X11-unix/X${display_number}"
display_lock="/tmp/.X${display_number}-lock"
xvfb_pid=""
app_pid=""

stop_children() {
  trap - INT TERM EXIT
  if [ -n "$app_pid" ] && kill -0 "$app_pid" 2>/dev/null; then
    kill -TERM "$app_pid" 2>/dev/null || true
  fi
  if [ -n "$xvfb_pid" ] && kill -0 "$xvfb_pid" 2>/dev/null; then
    kill -TERM "$xvfb_pid" 2>/dev/null || true
  fi
  [ -z "$app_pid" ] || wait "$app_pid" 2>/dev/null || true
  [ -z "$xvfb_pid" ] || wait "$xvfb_pid" 2>/dev/null || true
}

trap 'stop_children; exit 143' INT TERM
trap stop_children EXIT

# A stale lock/socket can remain after an unclean container termination.
rm -f "$display_lock" "$display_socket"
mkdir -p /tmp/.X11-unix

Xvfb "$DISPLAY" -screen 0 1920x1080x24 -nolisten tcp &
xvfb_pid=$!

ready=0
attempt=0
while [ "$attempt" -lt 50 ]; do
  if ! kill -0 "$xvfb_pid" 2>/dev/null; then
    echo "Xvfb exited before the display became ready" >&2
    exit 1
  fi
  if [ -S "$display_socket" ]; then
    ready=1
    break
  fi
  attempt=$((attempt + 1))
  sleep 0.1
done

if [ "$ready" -ne 1 ]; then
  echo "Xvfb display socket was not ready after 5 seconds" >&2
  exit 1
fi

uvicorn main:app --host 0.0.0.0 --port 8001 --workers 1 &
app_pid=$!

# Keep the container healthy only while both the API and virtual display are
# alive. Docker's restart policy will recreate the complete pair if either one
# exits, instead of leaving a healthy-looking API with a dead X server.
while kill -0 "$xvfb_pid" 2>/dev/null && kill -0 "$app_pid" 2>/dev/null; do
  sleep 1
done

if ! kill -0 "$xvfb_pid" 2>/dev/null; then
  echo "Xvfb stopped unexpectedly; terminating TikTok backend" >&2
else
  echo "TikTok backend stopped; terminating Xvfb" >&2
fi
exit 1
