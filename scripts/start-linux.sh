#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$REPO_DIR"

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: npm is not installed or not in PATH." >&2
  exit 1
fi

if [ ! -d "$REPO_DIR/node_modules" ]; then
  echo "Installing dependencies..."
  npm ci
  npm run plugins:setup
fi

create_desktop_shortcut() {
  local desktop_file_content
  desktop_file_content="[Desktop Entry]
Type=Application
Name=LearnHarness
Comment=An agent harness for learning
Exec=bash -lc '\"$SCRIPT_DIR/start-linux.sh\"'
Path=$REPO_DIR
Icon=$REPO_DIR/build/icon.png
Terminal=false
Categories=Education;Development;
StartupWMClass=learnharness
"

  # App launcher entry
  local app_dir="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "$app_dir"
  local app_entry="$app_dir/learnharness-local.desktop"
  printf '%s' "$desktop_file_content" > "$app_entry"
  chmod +x "$app_entry"

  # Desktop shortcut
  local desktop_dir=""
  if command -v xdg-user-dir >/dev/null 2>&1; then
    desktop_dir="$(xdg-user-dir DESKTOP 2>/dev/null || true)"
  fi
  if [ -z "$desktop_dir" ] && [ -d "$HOME/Desktop" ]; then
    desktop_dir="$HOME/Desktop"
  fi

  if [ -n "$desktop_dir" ] && [ -d "$desktop_dir" ]; then
    local desktop_entry="$desktop_dir/LearnHarness.desktop"
    printf '%s' "$desktop_file_content" > "$desktop_entry"
    chmod +x "$desktop_entry"
    if command -v gio >/dev/null 2>&1; then
      gio set "$desktop_entry" metadata::trusted true 2>/dev/null || true
    fi
  fi
}

create_desktop_shortcut

exec npm run desktop:dev
