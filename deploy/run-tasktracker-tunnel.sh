#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

RUNTIME_HOST="${RUNTIME_HOST:-127.0.0.1}"
RUNTIME_PORT="${RUNTIME_PORT:-4231}"
PUBLIC_HOST="${PUBLIC_HOST:-theeffect3.com}"
FTP_HOST="${FTP_HOST:?FTP_HOST is required}"
FTP_USER="${FTP_USER:?FTP_USER is required}"
FTP_PASS="${FTP_PASS:?FTP_PASS is required}"
TEMPLATE_PATH="${TEMPLATE_PATH:-${SCRIPT_DIR}/tasktracker-proxy-template.php}"
API_UPSTREAM_TEMPLATE_PATH="${API_UPSTREAM_TEMPLATE_PATH:-${SCRIPT_DIR}/tasktracker-api-upstream-template.php}"
UPLOAD_READY_PATH="${UPLOAD_READY_PATH:-}"
REMOTE_PATH="${REMOTE_PATH:-tasktracker/index.php}"
API_UPSTREAM_UPLOAD_READY_PATH="${API_UPSTREAM_UPLOAD_READY_PATH:-}"
API_UPSTREAM_REMOTE_PATH="${API_UPSTREAM_REMOTE_PATH:-tasktracker/api-upstream.php}"
STATE_FILE="${STATE_FILE:-/Users/choto/effect3-tasktracker-runtime/logs/current-tunnel-url.txt}"

mkdir -p "$(dirname "$STATE_FILE")"

update_proxy() {
  local upstream_origin="$1"
  local upstream_host="${upstream_origin#https://}"
  upstream_host="${upstream_host#http://}"
  upstream_host="${upstream_host%%/*}"

  local tmp_file
  tmp_file="$(mktemp)"

  sed \
    -e "s|__UPSTREAM_ORIGIN__|${upstream_origin}|g" \
    -e "s|__UPSTREAM_HOST__|${upstream_host}|g" \
    "$TEMPLATE_PATH" > "$tmp_file"

  if [[ -n "$UPLOAD_READY_PATH" ]]; then
    mkdir -p "$(dirname "$UPLOAD_READY_PATH")"
    cp "$tmp_file" "$UPLOAD_READY_PATH"
  fi
  curl -sS --ftp-create-dirs --user "${FTP_USER}:${FTP_PASS}" -T "$tmp_file" "ftp://${FTP_HOST}/${REMOTE_PATH}" >/dev/null
  rm -f "$tmp_file"

  local api_upstream_tmp
  api_upstream_tmp="$(mktemp)"
  sed -e "s|__UPSTREAM_ORIGIN__|${upstream_origin}|g" "$API_UPSTREAM_TEMPLATE_PATH" > "$api_upstream_tmp"
  if [[ -n "$API_UPSTREAM_UPLOAD_READY_PATH" ]]; then
    mkdir -p "$(dirname "$API_UPSTREAM_UPLOAD_READY_PATH")"
    cp "$api_upstream_tmp" "$API_UPSTREAM_UPLOAD_READY_PATH"
  fi
  curl -sS --ftp-create-dirs --user "${FTP_USER}:${FTP_PASS}" -T "$api_upstream_tmp" "ftp://${FTP_HOST}/${API_UPSTREAM_REMOTE_PATH}" >/dev/null
  rm -f "$api_upstream_tmp"

  print -r -- "Updated https://${PUBLIC_HOST}/tasktracker -> ${upstream_origin}"
}

ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -R 80:${RUNTIME_HOST}:${RUNTIME_PORT} nokey@localhost.run 2>&1 | \
while IFS= read -r line; do
  print -r -- "$line"

  upstream_origin="$(print -r -- "$line" | grep -oE 'https://[a-z0-9]+\.lhr\.life' | tail -n 1 || true)"
  if [[ -z "${upstream_origin}" ]]; then
    continue
  fi

  last_origin=""
  if [[ -f "$STATE_FILE" ]]; then
    last_origin="$(<"$STATE_FILE")"
  fi

  if [[ "$upstream_origin" == "$last_origin" ]]; then
    continue
  fi

  print -r -- "$upstream_origin" > "$STATE_FILE"
  update_proxy "$upstream_origin"
done
