#!/usr/bin/env bash
set -euo pipefail

# mLearn cross-platform installer for Linux (x64) and macOS (arm64, x64).
# Repo: https://github.com/david-moldovan/lh-mobile

REPO="david-moldovan/lh-mobile"
APP_NAME="mLearn"
BIN_NAME="mlearn"
DESKTOP_ID="mlearn.desktop"
MIN_NODE_MAJOR=24
GIT_URL="https://github.com/${REPO}.git"
API_BASE="https://api.github.com/repos/${REPO}"
RAW_BASE="https://raw.githubusercontent.com/${REPO}"

FROM_SOURCE=0
REQUESTED_VERSION=""
BRANCH="main"
METHOD="auto"
ASSUME_YES=0
TMP_DIR=""

usage() {
  cat <<'EOF'
Usage: install.sh [OPTIONS]

Install mLearn on Linux (x64) or macOS (arm64, x64).

By default, downloads and verifies the latest GitHub Release (falling back to
building from source if no release has been published yet).

Options:
  --from-source              Clone the repo and build mLearn locally
  --version <tag>            Install a specific release tag (e.g. v0.3.0)
  --branch <ref>             Git branch/tag/ref for --from-source (default: main)
  --method <mode>            Linux install method: auto, deb, rpm, pacman, appimage
                             (default: auto)
  -y, --yes                  Accept prompts automatically
  -h, --help                 Show this help message and exit

Examples:
  curl -fsSL https://raw.githubusercontent.com/david-moldovan/lh-mobile/main/install/install.sh | bash
  bash install/install.sh --method appimage
  bash install/install.sh --from-source --branch main
  bash install/install.sh --version v0.3.0
EOF
}

log() {
  printf '[mLearn] %s\n' "$*"
}

warn() {
  printf '[mLearn] Warning: %s\n' "$*" >&2
}

die() {
  printf '[mLearn] Error: %s\n' "$*" >&2
  exit 1
}

cleanup() {
  if [[ -n "$TMP_DIR" && -d "$TMP_DIR" ]]; then
    rm -rf "$TMP_DIR"
  fi
}
trap cleanup EXIT

confirm() {
  local prompt="$1"
  local default="${2:-Y}"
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
    if [[ "$default" == "Y" ]]; then
      log "${prompt} (non-interactive; continuing)"
      return 0
    fi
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
      --from-source)
        FROM_SOURCE=1
        shift
        ;;
      --version)
        [[ $# -ge 2 ]] || die "--version requires a tag argument"
        REQUESTED_VERSION="$2"
        shift 2
        ;;
      --branch)
        [[ $# -ge 2 ]] || die "--branch requires a ref argument"
        BRANCH="$2"
        shift 2
        ;;
      --method)
        [[ $# -ge 2 ]] || die "--method requires one of: auto, deb, rpm, pacman, appimage"
        METHOD="$2"
        case "$METHOD" in
          auto|deb|rpm|pacman|appimage) ;;
          *) die "Invalid --method '$METHOD'. Expected: auto, deb, rpm, pacman, appimage" ;;
        esac
        shift 2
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

detect_platform() {
  local raw_os raw_arch
  raw_os="$(uname -s)"
  raw_arch="$(uname -m)"

  case "$raw_os" in
    Linux)  OS="linux" ;;
    Darwin) OS="darwin" ;;
    *) die "Unsupported operating system: ${raw_os}. On Windows, use install/install.ps1." ;;
  esac

  case "$raw_arch" in
    x86_64|amd64)  ARCH="x64" ;;
    arm64|aarch64) ARCH="arm64" ;;
    *) die "Unsupported CPU architecture: ${raw_arch}." ;;
  esac

  if [[ "$OS" == "linux" && "$ARCH" != "x64" ]]; then
    die "Linux prebuilt installers currently support x64 only (detected: ${raw_arch})."
  fi

  if [[ "$OS" == "linux" ]]; then
    DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
    INSTALL_DIR="${DATA_HOME}/mlearn"
    BIN_DIR="${HOME}/.local/bin"
    APPLICATIONS_DIR="${DATA_HOME}/applications"
    ICON_DIR="${DATA_HOME}/icons/hicolor/512x512/apps"
    SOURCE_DIR="${INSTALL_DIR}/source"
  else
    INSTALL_DIR="${HOME}/Library/Application Support/mLearn-installer"
    SOURCE_DIR="${INSTALL_DIR}/source"
  fi
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1. $2"
}

compute_sha512_base64() {
  local file="$1"
  [[ -f "$file" ]] || die "File not found for checksum: ${file}"

  if command -v openssl >/dev/null 2>&1 && command -v base64 >/dev/null 2>&1; then
    openssl dgst -sha512 -binary "$file" | base64 | tr -d '\r\n'
    printf '\n'
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c '
import base64, hashlib, sys
h = hashlib.sha512()
with open(sys.argv[1], "rb") as f:
    for chunk in iter(lambda: f.read(1048576), b""):
        h.update(chunk)
print(base64.b64encode(h.digest()).decode("ascii"))
' "$file"
  elif command -v node >/dev/null 2>&1; then
    node -e '
const fs = require("fs");
const crypto = require("crypto");
const h = crypto.createHash("sha512");
h.update(fs.readFileSync(process.argv[1]));
console.log(h.digest("base64"));
' "$file"
  else
    die "Cannot verify SHA-512 checksum: install openssl, python3, or node."
  fi
}

extract_sha512_from_yml() {
  local yml_file="$1"
  local artifact_name="$2"

  awk -v target="$artifact_name" '
    function trim(s) {
      sub(/^[ \t]+/, "", s)
      sub(/[ \t\r]+$/, "", s)
      if ((s ~ /^".*"$/) || (s ~ /^'\''.*'\''$/)) {
        s = substr(s, 2, length(s) - 2)
      }
      return s
    }
    {
      line = $0
      sub(/\r$/, "", line)
      if (line ~ /^path:[ \t]*/) {
        val = line
        sub(/^path:[ \t]*/, "", val)
        top_path = trim(val)
      } else if (line ~ /^sha512:[ \t]*/) {
        val = line
        sub(/^sha512:[ \t]*/, "", val)
        top_sha = trim(val)
      } else if (line ~ /^[ \t]*-[ \t]*url:[ \t]*/) {
        val = line
        sub(/^[ \t]*-[ \t]*url:[ \t]*/, "", val)
        cur_url = trim(val)
      } else if (line ~ /^[ \t]+url:[ \t]*/) {
        val = line
        sub(/^[ \t]+url:[ \t]*/, "", val)
        cur_url = trim(val)
      } else if (line ~ /^[ \t]+sha512:[ \t]*/) {
        val = line
        sub(/^[ \t]+sha512:[ \t]*/, "", val)
        if (cur_url == target) {
          print trim(val)
          found = 1
          exit 0
        }
      }
    }
    END {
      if (!found && top_path == target && top_sha != "") {
        print top_sha
      }
    }
  ' "$yml_file"
}

verify_sha512() {
  local file="$1"
  local yml_file="$2"
  local artifact_name="$3"

  local expected actual
  expected="$(extract_sha512_from_yml "$yml_file" "$artifact_name")"
  if [[ -z "$expected" ]]; then
    die "Could not find sha512 entry for '${artifact_name}' in ${yml_file}."
  fi

  actual="$(compute_sha512_base64 "$file")"
  if [[ "$actual" != "$expected" ]]; then
    die "SHA-512 verification failed for ${artifact_name}!
  Expected: ${expected}
  Actual:   ${actual}"
  fi
  log "Verified Base64 SHA-512 for ${artifact_name}."
}

extract_tag_name() {
  local json="$1"
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json, sys; print(json.load(sys.stdin).get("tag_name", ""))' <<<"$json"
  elif command -v node >/dev/null 2>&1; then
    node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(d.tag_name || "");' <<<"$json"
  else
    printf '%s' "$json" | tr '\n' ' ' | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p'
  fi
}

download_file() {
  local url="$1"
  local dest="$2"
  curl -fsSL --retry 3 --retry-delay 1 -o "$dest" "$url"
}

fetch_release_tag() {
  local url response http_code body curl_rc=0

  if [[ -n "$REQUESTED_VERSION" ]]; then
    url="${API_BASE}/releases/tags/${REQUESTED_VERSION}"
  else
    url="${API_BASE}/releases/latest"
  fi

  response="$(curl -sS -L -w $'\n%{http_code}' -H "Accept: application/vnd.github+json" "$url")" || curl_rc=$?
  if [[ "$curl_rc" -ne 0 ]]; then
    die "Failed to query GitHub Releases API (${url})."
  fi

  http_code="$(printf '%s\n' "$response" | tail -n1)"
  body="$(printf '%s\n' "$response" | sed '$d')"

  if [[ "$http_code" == "404" ]]; then
    RELEASE_HTTP_STATUS="404"
    RELEASE_TAG=""
    return 0
  fi

  if [[ "$http_code" != "200" ]]; then
    die "GitHub Releases API returned HTTP ${http_code} for ${url}."
  fi

  RELEASE_HTTP_STATUS="200"
  RELEASE_TAG="$(extract_tag_name "$body")"
  if [[ -z "$RELEASE_TAG" ]]; then
    die "Could not parse tag_name from GitHub Releases API response."
  fi
}

write_linux_desktop_entry() {
  local exec_path="$1"
  local icon_name="${2:-mlearn}"
  local exec_field="$exec_path"
  case "$exec_path" in
    *[[:space:]]*) exec_field="\"${exec_path}\"" ;;
  esac

  mkdir -p "$APPLICATIONS_DIR"
  cat > "${APPLICATIONS_DIR}/${DESKTOP_ID}" <<EOF
[Desktop Entry]
Type=Application
Name=${APP_NAME}
Comment=Interactive learning desktop app
Exec=${exec_field} %U
Icon=${icon_name}
Terminal=false
Categories=Education;
StartupWMClass=${BIN_NAME}
StartupNotify=true
EOF

  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$APPLICATIONS_DIR" >/dev/null 2>&1 || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t "${DATA_HOME}/icons/hicolor" >/dev/null 2>&1 || true
  fi
}

install_linux_appimage() {
  local appimage_src="$1"
  local icon_src="${2:-}"
  local icon_ref="${3:-$BRANCH}"

  mkdir -p "$INSTALL_DIR" "$BIN_DIR" "$APPLICATIONS_DIR" "$ICON_DIR"

  local dest_appimage="${INSTALL_DIR}/${APP_NAME}.AppImage"
  cp "$appimage_src" "$dest_appimage"
  chmod +x "$dest_appimage"

  local dest_icon="${ICON_DIR}/${BIN_NAME}.png"
  if [[ -n "$icon_src" && -f "$icon_src" ]]; then
    cp "$icon_src" "$dest_icon"
  elif command -v curl >/dev/null 2>&1; then
    download_file "${RAW_BASE}/${icon_ref}/build/icon.png" "$dest_icon" || warn "Could not download app icon."
  fi

  write_linux_desktop_entry "$dest_appimage" "$BIN_NAME"
  ln -sf "$dest_appimage" "${BIN_DIR}/${BIN_NAME}"

  log "Installed AppImage to ${dest_appimage}"
  log "Created desktop entry at ${APPLICATIONS_DIR}/${DESKTOP_ID}"
  log "Symlinked CLI launcher at ${BIN_DIR}/${BIN_NAME}"

  case ":${PATH}:" in
    *":${BIN_DIR}:"*) ;;
    *) warn "${BIN_DIR} is not in your PATH. Add it to launch '${BIN_NAME}' from a terminal." ;;
  esac
}

detect_linux_method() {
  if [[ "$METHOD" != "auto" ]]; then
    printf '%s\n' "$METHOD"
    return 0
  fi

  if command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1; then
    printf 'deb\n'
  elif command -v dnf >/dev/null 2>&1 || command -v zypper >/dev/null 2>&1; then
    printf 'rpm\n'
  elif command -v pacman >/dev/null 2>&1; then
    printf 'pacman\n'
  elif command -v rpm >/dev/null 2>&1; then
    printf 'rpm\n'
  else
    printf 'appimage\n'
  fi
}

install_macos_app_bundle() {
  local src_app="$1"
  local apps_dir="/Applications"
  if [[ ! -w "$apps_dir" ]]; then
    apps_dir="${HOME}/Applications"
    mkdir -p "$apps_dir"
  fi

  local dest_app="${apps_dir}/${APP_NAME}.app"
  log "Installing ${APP_NAME}.app to ${dest_app}..."
  if [[ -d "$dest_app" ]]; then
    rm -rf "$dest_app"
  fi
  if command -v ditto >/dev/null 2>&1; then
    ditto "$src_app" "$dest_app"
  else
    cp -R "$src_app" "$dest_app"
  fi

  if command -v xattr >/dev/null 2>&1; then
    xattr -dr com.apple.quarantine "$dest_app" 2>/dev/null || true
  fi
  log "Installed ${dest_app}."
}

save_uninstaller() {
  local script_dir=""
  if [[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
    script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  fi

  mkdir -p "$INSTALL_DIR" 2>/dev/null || return 0
  local dest="${INSTALL_DIR}/uninstall.sh"

  if [[ -n "$script_dir" && -f "${script_dir}/uninstall.sh" ]]; then
    cp "${script_dir}/uninstall.sh" "$dest"
    chmod +x "$dest"
  elif command -v curl >/dev/null 2>&1; then
    if download_file "${RAW_BASE}/${BRANCH}/install/uninstall.sh" "$dest" 2>/dev/null; then
      chmod +x "$dest"
    fi
  fi
}

install_from_release() {
  require_cmd curl "Please install curl and retry."
  local tag="$1"
  local ver="${tag#v}"
  local release_base="https://github.com/${REPO}/releases/download/${tag}"

  TMP_DIR="$(mktemp -d)"

  if [[ "$OS" == "linux" ]]; then
    local pkg_method artifact feed_name="latest-linux.yml"
    pkg_method="$(detect_linux_method)"
    case "$pkg_method" in
      deb)      artifact="${APP_NAME}-${ver}-amd64.deb" ;;
      rpm)      artifact="${APP_NAME}-${ver}-x86_64.rpm" ;;
      pacman)   artifact="${APP_NAME}-${ver}-x64.pacman" ;;
      appimage) artifact="${APP_NAME}-${ver}-x86_64.AppImage" ;;
    esac

    log "Installing ${APP_NAME} ${tag} (${pkg_method})..."
    download_file "${release_base}/${feed_name}" "${TMP_DIR}/${feed_name}"
    download_file "${release_base}/${artifact}" "${TMP_DIR}/${artifact}"
    verify_sha512 "${TMP_DIR}/${artifact}" "${TMP_DIR}/${feed_name}" "$artifact"

    case "$pkg_method" in
      deb)
        chmod a+rx "$TMP_DIR" 2>/dev/null || true
        chmod a+r "${TMP_DIR}/${artifact}" 2>/dev/null || true
        if command -v apt-get >/dev/null 2>&1; then
          run_privileged apt-get install -y "${TMP_DIR}/${artifact}"
        else
          run_privileged dpkg -i "${TMP_DIR}/${artifact}"
        fi
        ;;
      rpm)
        if command -v dnf >/dev/null 2>&1; then
          run_privileged dnf install -y --nogpgcheck "${TMP_DIR}/${artifact}"
        elif command -v zypper >/dev/null 2>&1; then
          run_privileged zypper --non-interactive install --allow-unsigned-rpm "${TMP_DIR}/${artifact}"
        else
          run_privileged rpm -Uvh "${TMP_DIR}/${artifact}"
        fi
        ;;
      pacman)
        run_privileged pacman -U --noconfirm "${TMP_DIR}/${artifact}"
        ;;
      appimage)
        install_linux_appimage "${TMP_DIR}/${artifact}" "" "$tag"
        ;;
    esac
  else
    local artifact="${APP_NAME}-${ver}-${ARCH}-mac.zip"
    local feed_name="latest-mac.yml"
    log "Installing ${APP_NAME} ${tag} (macOS ${ARCH})..."
    download_file "${release_base}/${feed_name}" "${TMP_DIR}/${feed_name}"
    download_file "${release_base}/${artifact}" "${TMP_DIR}/${artifact}"
    verify_sha512 "${TMP_DIR}/${artifact}" "${TMP_DIR}/${feed_name}" "$artifact"

    local extract_dir="${TMP_DIR}/extract"
    mkdir -p "$extract_dir"
    if command -v ditto >/dev/null 2>&1; then
      ditto -xk "${TMP_DIR}/${artifact}" "$extract_dir"
    elif command -v unzip >/dev/null 2>&1; then
      unzip -q "${TMP_DIR}/${artifact}" -d "$extract_dir"
    else
      die "Need 'ditto' or 'unzip' to extract ${artifact}."
    fi

    local app_bundle
    app_bundle="$(find "$extract_dir" -maxdepth 2 -name "${APP_NAME}.app" -type d | head -n 1)"
    [[ -n "$app_bundle" ]] || die "Could not find ${APP_NAME}.app inside ${artifact}."
    install_macos_app_bundle "$app_bundle"
  fi

  save_uninstaller
  log "${APP_NAME} ${tag} installation complete!"
}

check_source_prereqs() {
  if ! command -v git >/dev/null 2>&1; then
    if [[ "$OS" == "darwin" ]]; then
      die "git is required for --from-source. Install Xcode Command Line Tools: xcode-select --install"
    else
      die "git is required for --from-source. Install it via your package manager (e.g. sudo apt install git)."
    fi
  fi

  if ! command -v node >/dev/null 2>&1; then
    die "Node.js >= ${MIN_NODE_MAJOR} is required for --from-source (for node:sqlite and module.registerHooks).
Install via nvm (recommended):
  nvm install ${MIN_NODE_MAJOR} && nvm use ${MIN_NODE_MAJOR}
Or download from https://nodejs.org/"
  fi

  local node_major
  node_major="$(node -p 'Number(process.versions.node.split(".")[0])')"
  if [[ "$node_major" -lt "$MIN_NODE_MAJOR" ]]; then
    die "Node.js >= ${MIN_NODE_MAJOR} is required for --from-source (found v$(node -v | sed 's/^v//')).
Upgrade via nvm:
  nvm install ${MIN_NODE_MAJOR} && nvm use ${MIN_NODE_MAJOR}
Or download from https://nodejs.org/"
  fi

  require_cmd npm "npm should be installed alongside Node.js >= ${MIN_NODE_MAJOR}."
}

install_from_source() {
  check_source_prereqs

  if ! confirm "Build and install ${APP_NAME} from source (branch '${BRANCH}')?" "Y"; then
    log "Installation cancelled."
    exit 0
  fi

  log "Preparing source checkout in ${SOURCE_DIR} (branch: ${BRANCH})..."
  if [[ -d "${SOURCE_DIR}/.git" ]]; then
    git -C "$SOURCE_DIR" fetch --depth 1 origin "$BRANCH"
    git -C "$SOURCE_DIR" checkout --force --detach FETCH_HEAD
  else
    mkdir -p "$(dirname "$SOURCE_DIR")"
    git clone --depth 1 --branch "$BRANCH" "$GIT_URL" "$SOURCE_DIR"
  fi

  (
    cd "$SOURCE_DIR"
    rm -rf .next/standalone dist
    log "Installing dependencies (npm ci)..."
    npm ci
    log "Setting up plugins (npm run plugins:setup)..."
    npm run plugins:setup
    log "Building web bundle (npm run build)..."
    NODE_OPTIONS="--max-old-space-size=4096" npm run build
    log "Building standalone server (node scripts/build-server.mjs)..."
    node scripts/build-server.mjs

    if [[ "$OS" == "linux" ]]; then
      log "Packaging Linux AppImage..."
      npx electron-builder --linux AppImage --x64 --publish never
    else
      log "Packaging macOS app (${ARCH})..."
      CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac "--${ARCH}" --dir --publish never -c.mac.notarize=false -c.mac.icon=build/icon.icns
    fi
  )

  if [[ "$OS" == "linux" ]]; then
    local built_appimage
    built_appimage="$(find "${SOURCE_DIR}/dist" -maxdepth 1 -name "${APP_NAME}-*.AppImage" -type f | head -n 1)"
    [[ -n "$built_appimage" ]] || die "Built AppImage not found in ${SOURCE_DIR}/dist."
    install_linux_appimage "$built_appimage" "${SOURCE_DIR}/build/icon.png" "$BRANCH"
  else
    local built_app=""
    if [[ -d "${SOURCE_DIR}/dist/mac-${ARCH}/${APP_NAME}.app" ]]; then
      built_app="${SOURCE_DIR}/dist/mac-${ARCH}/${APP_NAME}.app"
    elif [[ -d "${SOURCE_DIR}/dist/mac/${APP_NAME}.app" ]]; then
      built_app="${SOURCE_DIR}/dist/mac/${APP_NAME}.app"
    fi
    [[ -n "$built_app" ]] || die "Built ${APP_NAME}.app not found in ${SOURCE_DIR}/dist."
    install_macos_app_bundle "$built_app"
  fi

  save_uninstaller
  log "${APP_NAME} source build installation complete!"
}

main() {
  parse_args "$@"
  detect_platform

  if [[ "$FROM_SOURCE" -eq 1 ]]; then
    install_from_source
    return 0
  fi

  require_cmd curl "Please install curl and retry, or run with --from-source."
  fetch_release_tag

  if [[ "$RELEASE_HTTP_STATUS" == "404" ]]; then
    if [[ -n "$REQUESTED_VERSION" ]]; then
      die "Release '${REQUESTED_VERSION}' was not found on GitHub (${API_BASE}/releases/tags/${REQUESTED_VERSION})."
    fi
    warn "No published GitHub Release found yet for ${REPO}. Falling back to --from-source."
    install_from_source
    return 0
  fi

  install_from_release "$RELEASE_TAG"
}

main "$@"
