#!/bin/sh
# VaaniSign backend: Python ML service (internal :8001) + Go public
# server ($PORT, Render sets it; default 8000). One container, both.
set -e
cd "$(dirname "$0")/.."

# Python ML service in background (WLASL/ASL inside Python).
PORT=8001 python3 backend/python/app.py &

# Go is the public process; exec so it receives signals directly.
export PYTHON_BACKEND_URL="${PYTHON_BACKEND_URL:-http://127.0.0.1:8001}"
export PORT="${PORT:-8000}"
if [ -x ./server ]; then
  exec ./server
else
  exec go run ./backend/go
fi
