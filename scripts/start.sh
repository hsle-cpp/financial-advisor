#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_DIR="$ROOT_DIR/.run"
MODE="${1:---mock}"
case "$MODE" in
  --mock) AI_MODE=mock ;;
  --offline) AI_MODE=offline ;;
  --local) AI_MODE=local ;;
  *) echo "Usage: ./scripts/start.sh [--mock|--offline|--local]" >&2; exit 2 ;;
esac

command -v python3 >/dev/null || { echo 'Python 3.11+ is required.' >&2; exit 1; }
python3 -c 'import sys; assert sys.version_info >= (3, 11), "Python 3.11+ is required"'
command -v npm >/dev/null || { echo 'Node.js and npm are required.' >&2; exit 1; }
command -v curl >/dev/null || { echo 'curl is required.' >&2; exit 1; }

if [ -f "$RUN_DIR/api.pid" ] || [ -f "$RUN_DIR/web.pid" ]; then
  echo 'Anix has startup PID files. Run ./scripts/stop.sh first.' >&2
  exit 1
fi
python3 - <<'PY'
import socket
for port in (8080, 5173):
    with socket.socket() as sock:
        if sock.connect_ex(('127.0.0.1', port)) == 0:
            raise SystemExit(f'Port {port} is already in use. Stop the existing server before starting Anix.')
PY

if [ ! -x "$ROOT_DIR/.venv/bin/python" ]; then
  python3 -m venv "$ROOT_DIR/.venv"
fi
if ! "$ROOT_DIR/.venv/bin/python" -c 'import fastapi, uvicorn' 2>/dev/null; then
  "$ROOT_DIR/.venv/bin/python" -m pip install -r "$ROOT_DIR/python_backend/requirements.txt"
fi
if [ ! -x "$ROOT_DIR/frontend/node_modules/.bin/vite" ]; then
  (cd "$ROOT_DIR/frontend" && npm ci)
fi

mkdir -p "$RUN_DIR"
DB_FILE="${ANIX_DB_PATH:-$ROOT_DIR/data/anix-dev.sqlite3}"
cleanup_on_error() {
  if [ -f "$RUN_DIR/api.pid" ] || [ -f "$RUN_DIR/web.pid" ]; then
    "$ROOT_DIR/scripts/stop.sh" >/dev/null 2>&1 || true
  fi
}
trap cleanup_on_error ERR
(
  cd "$ROOT_DIR"
  ANIX_AI_MODE="$AI_MODE" ANIX_DB_PATH="$DB_FILE" nohup "$ROOT_DIR/.venv/bin/uvicorn" python_backend.app:app --host 127.0.0.1 --port 8080 --reload > "$RUN_DIR/api.log" 2>&1 < /dev/null &
  echo $! > "$RUN_DIR/api.pid"
)
(
  cd "$ROOT_DIR/frontend"
  nohup "$ROOT_DIR/frontend/node_modules/.bin/vite" --host 127.0.0.1 --strictPort > "$RUN_DIR/web.log" 2>&1 < /dev/null &
  echo $! > "$RUN_DIR/web.pid"
)
for attempt in {1..40}; do
  if curl -fsS http://127.0.0.1:8080/api/agent-reviews/setup >/dev/null 2>&1 && curl -fsS http://127.0.0.1:5173/ >/dev/null 2>&1; then
    printf 'Anix is running at http://127.0.0.1:5173/ (%s mode).\n' "$AI_MODE"
    printf 'Stop it with ./scripts/stop.sh. Logs: .run/api.log and .run/web.log\n'
    trap - ERR
    exit 0
  fi
  sleep 0.25
done
echo 'Anix did not become ready. Check .run/api.log and .run/web.log.' >&2
exit 1
