#!/usr/bin/env bash
set -euo pipefail

# mLearn uninstaller for Linux and macOS.
# Preserves user data (~/.config/mLearn / ~/Library/Application Support/mLearn)
# unless --purge-data is passed.

APP_NAME="mLearn"
BIN_NAME="mlearn"
DESKTOP_ID="mlearn.desktop"

PURGE_DATA=0
ASSUME_YES=0

usage() {
  cat <<'EOF'
Usage: uninstall.sh [OPTIONS]

Uninstall mLearn from Linux or macOS.

By default, your personal data is preserved:
  Linux: ~/.config/mLearn
  macOS: ~/Library/Application Support/mLearn

Options:
  --purge-data               Also delete user data directory
  -y, --yes                  Accept prompts automatically
  -h, --help                 Show this help message and exit
EOF
}

log() {
  printf '[mLearn] %s\n' "$*"
}

die() {
  printf '[mLearn] Error: %s\n' "$*" >&2
  exit 1
}

confirm() {
  local prompt="$1"
  local default="${2:-N}"
  local reply=""

  if [[ "$ASSUME_YES" -eq 1 ]]; then
    return 0
  fi

  if [[ -r /dev/tty ]]; then
    if [[ "$default" == "Y" ]]; then
      printf '%s [Y/n] ' "$prompt" >/dev/tty
    else
      printf '%s [y/N] ' "$prompt" >/dev/tty
    fi
    IFS= read -r reply </dev/tty || reply=""
  else
    return 1
  fi

  reply="${reply:-$default}"
  case "$reply" in
    [Yy]|[Yy][Ee][Ss]) return 0 ;;
    *) return 1 ;;
  esac
}

run_privileged() {
  if [[ "$(id -u)" -eq 0 ]]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    die "Administrator privileges are required to run: $*"
  fi
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --purge-data)
        PURGE_DATA=1
        shift
        ;;
      -y|--yes)
        ASSUME_YES=1
        shift
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        die "Unknown option: $1 (try --help)"
        ;;
    esac
  done
}

uninstall_linux() {
  local data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
  local config_home="${XDG_CONFIG_HOME:-$HOME/.config}"
  local install_dir="${data_home}/mlearn"
  local bin_link="${HOME}/.local/bin/${BIN_NAME}"
  local desktop_file="${data_home}/applications/${DESKTOP_ID}"
  local icon_file="${data_home}/icons/hicolor/512x512/apps/${BIN_NAME}.png"
  local user_data="${config_home}/${APP_NAME}"

  if command -v dpkg-query >/dev/null 2>&1 && dpkg-query -W -f='${Status}\n' "$BIN_NAME" 2>/dev/null | grep -q "install ok installed"; then
    log "Removing .deb package '${BIN_NAME}'..."
    if command -v apt-get >/dev/null 2>&1; then
      run_privileged apt-get remove -y "$BIN_NAME"
    else
      run_privileged dpkg -r "$BIN_NAME"
    fi
  fi

  if command -v rpm >/dev/null 2>&1 && rpm -q "$BIN_NAME" >/dev/null 2>&1; then
    log "Removing .rpm package '${BIN_NAME}'..."
    if command -v dnf >/dev/null 2>&1; then
      run_privileged dnf remove -y "$BIN_NAME"
    elif command -v zypper >/dev/null 2>&1; then
      run_privileged zypper --non-interactive remove "$BIN_NAME"
    else
      run_privileged rpm -e "$BIN_NAME"
    fi
  fi

  if command -v pacman >/dev/null 2>&1 && pacman -Q "$BIN_NAME" >/dev/null 2>&1; then
    log "Removing pacman package '${BIN_NAME}'..."
    run_privileged pacman -R --noconfirm "$BIN_NAME"
  fi

  if [[ -L "$bin_link" || -f "$bin_link" ]]; then
    rm -f "$bin_link"
    log "Removed ${bin_link}"
  fi
  if [[ -f "$desktop_file" ]]; then
    rm -f "$desktop_file"
    log "Removed ${desktop_file}"
  fi
  if [[ -f "$icon_file" ]]; then
    rm -f "$icon_file"
    log "Removed ${icon_file}"
  fi
  if [[ -d "$install_dir" ]]; then
    rm -rf "$install_dir"
    log "Removed ${install_dir}"
  fi

  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${data_home}/applications" >/dev/null 2>&1 || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t "${data_home}/icons/hicolor" >/dev/null 2>&1 || true
  fi

  if [[ "$PURGE_DATA" -eq 1 && -d "$user_data" ]]; then
    if confirm "Delete all user data in ${user_data}?" "N"; then
      rm -rf "$user_data"
      log "Deleted user data: ${user_data}"
    else
      log "Preserved user data: ${user_data}"
    fi
  elif [[ -d "$user_data" ]]; then
    log "Preserved user data: ${user_data} (pass --purge-data to remove it)"
  fi
}

uninstall_macos() {
  local installer_dir="${HOME}/Library/Application Support/mLearn-installer"
  local user_data="${HOME}/Library/Application Support/${APP_NAME}"

  local app_path
  for app_path in "/Applications/${APP_NAME}.app" "${HOME}/Applications/${APP_NAME}.app"; do
    if [[ -d "$app_path" ]]; then
      if [[ -w "$(dirname "$app_path")" ]]; then
        rm -rf "$app_path"
      else
        run_privileged rm -rf "$app_path"
      fi
      log "Removed ${app_path}"
    fi
  done

  if [[ -d "$installer_dir" ]]; then
    rm -rf "$installer_dir"
    log "Removed ${installer_dir}"
  fi

  if [[ "$PURGE_DATA" -eq 1 && -d "$user_data" ]]; then
    if confirm "Delete all user data in ${user_data}?" "N"; then
      rm -rf "$user_data"
      log "Deleted user data: ${user_data}"
    else
      log "Preserved user data: ${user_data}"
    fi
  elif [[ -d "$user_data" ]]; then
    log "Preserved user data: ${user_data} (pass --purge-data to remove it)"
  fi
}

main() {
  parse_args "$@"
  case "$(uname -s)" in
    Linux)  uninstall_linux ;;
    Darwin) uninstall_macos ;;
    *) die "Unsupported operating system: $(uname -s). On Windows, use install/uninstall.ps1." ;;
  esac
  log "${APP_NAME} uninstall complete."
}

main "$@"
