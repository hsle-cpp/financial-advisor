#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_DIR="$ROOT_DIR/.run"

stop_process() {
  local name="$1" file="$2" expected="$3" pid command_line
  [ -f "$file" ] || return 0
  pid="$(cat "$file")"
  if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
    command_line="$(ps -p "$pid" -o command= 2>/dev/null || true)"
    if [[ "$command_line" == *"$expected"* ]]; then
      kill "$pid" 2>/dev/null || true
      echo "Stopped $name ($pid)."
    else
      echo "Skipped $name PID $pid because it belongs to another process." >&2
    fi
  fi
  rm -f "$file"
}

stop_process 'web app' "$RUN_DIR/web.pid" 'vite'
stop_process 'API' "$RUN_DIR/api.pid" 'uvicorn'
if [ ! -f "$RUN_DIR/web.pid" ] && [ ! -f "$RUN_DIR/api.pid" ]; then
  echo 'Anix startup processes are stopped.'
fi
