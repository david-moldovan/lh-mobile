#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_BIN="$REPO_DIR/dist/linux-unpacked/learnharness"

if [ ! -x "$APP_BIN" ]; then
  echo "Error: built app not found at $APP_BIN" >&2
  echo "Run 'npm run desktop:linux' first." >&2
  exit 1
fi

nohup "$APP_BIN" >/dev/null 2>&1 &
disown 2>/dev/null || true
