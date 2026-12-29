#!/usr/bin/env bash
set -euo pipefail
umask 077

base="$(realpath -m -- "${TRT_DOCKER_ROOT:-${HOME:?HOME must be set}/.local/share/trt-workspace-mcp}")"
state="$(realpath -m -- "${TRT_DOCKER_STATE_DIR:-$base/state}")"
app_env="$(realpath -m -- "${TRT_DOCKER_ENV_FILE:-$base/.env}")"
workspace="$(realpath -m -- "${TRT_WORKSPACE_HOST_PATH:-$HOME/trt-workspaces}")"
available="${TRT_NGINX_SITES_AVAILABLE:-/etc/nginx/sites-available/trt-workspace-mcp.conf}"
enabled="${TRT_NGINX_SITES_ENABLED:-/etc/nginx/sites-enabled/trt-workspace-mcp.conf}"
compose_project=trt-workspace-mcp
lib="${TRT_DOCKER_DEPLOY_LIB:-/usr/local/lib/trt-workspace-mcp/docker-deploy-lib.sh}"
health_checker="${TRT_HEALTH_CHECKER:-/usr/local/sbin/trt-workspace-mcp-health}"
[[ -r "$lib" && -r "$health_checker" ]] || { echo "Docker rollback helpers are missing; run deploy/bootstrap-ubuntu.sh first." >&2; exit 1; }
source "$lib"

current="$(readlink "$base/current" 2>/dev/null || true)"
previous="$(readlink "$base/previous" 2>/dev/null || true)"
[[ "$current" == "$base/releases/"* && -d "$current" ]] || { echo "No valid current deployment is recorded." >&2; exit 1; }
[[ "$previous" == "$base/releases/"* && -d "$previous" ]] || { echo "No previous deployment is available to restore." >&2; exit 1; }
[[ -f "$state/previous.env" && ! -L "$state/previous.env" ]] || { echo "Previous production environment backup is unavailable." >&2; exit 1; }
[[ -f "$app_env" && ! -L "$app_env" ]] || { echo "Current production environment file is unavailable." >&2; exit 1; }

current_image="$(cat "$current/image-ref")"
previous_image="$(cat "$previous/image-ref")"
[[ "$current_image" =~ ^ghcr\.io/tecresearchtechnologies/trt-workspace-mcp@sha256:[a-f0-9]{64}$ &&
   "$previous_image" =~ ^ghcr\.io/tecresearchtechnologies/trt-workspace-mcp@sha256:[a-f0-9]{64}$ ]] || { echo "A recorded image reference is invalid." >&2; exit 1; }
[[ -f "$state/previous.nginx" && ! -L "$state/previous.nginx" &&
   -f "$state/previous-nginx-enabled" && ! -L "$state/previous-nginx-enabled" ]] || { echo "Previous Nginx configuration backup is unavailable." >&2; exit 1; }
current_nginx_backup="$(cat "$state/previous.nginx")"
current_nginx_enabled="$(cat "$state/previous-nginx-enabled")"
current_domain="$(cat "$current/domain")"
previous_domain="$(cat "$previous/domain")"
[[ "$current_domain" =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$ &&
   "$previous_domain" =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$ ]] || { echo "Recorded deployment domain is invalid." >&2; exit 1; }

temp_env="$state/.rollback-env-$$"
temp_nginx="${available}.rollback-current-$$"
metadata_env="$state/.rollback-metadata-env-$$"
metadata_nginx="$state/.rollback-metadata-nginx-$$"
metadata_enabled="$state/.rollback-metadata-enabled-$$"
install -m 0600 "$app_env" "$temp_env"
if [[ -f "$current/nginx.template" && -f "$available" && ! -L "$available" ]]; then
  sed "s/__APP_DOMAIN__/$current_domain/g" "$current/nginx.template" > "$temp_nginx"
  if ! cmp -s "$temp_nginx" "$available"; then
    rm -f "$temp_env" "$temp_nginx"
    echo "The dedicated Nginx site changed after deployment; refusing to overwrite it during rollback." >&2
    exit 1
  fi
else
  rm -f "$temp_env" "$temp_nginx"
  echo "The dedicated Nginx site is missing or invalid; refusing to continue." >&2
  exit 1
fi

rollback_env="$state/previous.env"
rollback_complete=false
if [[ "$current_nginx_backup" != "ABSENT" ]]; then
  [[ "$current_nginx_backup" == "$state/nginx-backups/"* && -f "$current_nginx_backup" && ! -L "$current_nginx_backup" ]] || {
    rm -f "$temp_env" "$temp_nginx"
    echo "Previous Nginx backup path is invalid." >&2
    exit 1
  }
fi
[[ "$current_nginx_enabled" == true || "$current_nginx_enabled" == false ]] || { rm -f "$temp_env" "$temp_nginx"; echo "Previous Nginx state is invalid." >&2; exit 1; }
previous_nginx_backup="$(cat "$previous/nginx-backup")"
previous_nginx_enabled="$(cat "$previous/nginx-enabled-before")"
if [[ "$previous_nginx_backup" != "ABSENT" ]]; then
  [[ "$previous_nginx_backup" == "$state/nginx-backups/"* && -f "$previous_nginx_backup" && ! -L "$previous_nginx_backup" ]] || {
    rm -f "$temp_env" "$temp_nginx"
    echo "Restored release Nginx backup reference is invalid." >&2
    exit 1
  }
fi
[[ "$previous_nginx_enabled" == true || "$previous_nginx_enabled" == false ]] || {
  rm -f "$temp_env" "$temp_nginx"
  echo "Restored release Nginx state is invalid." >&2
  exit 1
}
install -m 0600 "$state/previous.env" "$metadata_env"
install -m 0600 "$state/previous.nginx" "$metadata_nginx"
install -m 0600 "$state/previous-nginx-enabled" "$metadata_enabled"
compose() {
  local compose_image="${TRT_MCP_IMAGE_OVERRIDE:-$previous_image}"
  TRT_MCP_IMAGE="$compose_image" TRT_MCP_ENV_FILE="$app_env" TRT_WORKSPACE_HOST_PATH="$workspace" \
    docker compose --project-name "$compose_project" --file "$1" "${@:2}"
}
restore_current_deployment() {
  local container_id
  install -m 0600 "$temp_env" "$app_env"
  trt_atomic_symlink "$current" "$base/current"
  trt_atomic_symlink "$previous" "$base/previous"
  sed "s/__APP_DOMAIN__/$current_domain/g" "$current/nginx.template" > "$temp_nginx"
  install -m 0644 "$temp_nginx" "$available"
  if [[ "$current_nginx_enabled" == true ]]; then
    [[ -L "$enabled" ]] || ln -s "$available" "$enabled"
  else
    [[ ! -L "$enabled" ]] || rm -- "$enabled"
  fi
  nginx -t && systemctl reload nginx
  TRT_MCP_IMAGE_OVERRIDE="$current_image" compose "$current/compose.yaml" up -d --no-build --pull never
  container_id="$(TRT_MCP_IMAGE_OVERRIDE="$current_image" compose "$current/compose.yaml" ps -q trt-workspace-mcp)"
  bash "$health_checker" "$container_id" "https://$current_domain" "$app_env"
}
on_exit() {
  local status=$?
  if [[ "$status" -ne 0 && "$rollback_complete" != true ]]; then
    echo "Rollback did not complete; restoring the current deployment." >&2
    set +e
    restore_current_deployment
    install -m 0600 "$metadata_env" "$state/previous.env"
    install -m 0600 "$metadata_nginx" "$state/previous.nginx"
    install -m 0600 "$metadata_enabled" "$state/previous-nginx-enabled"
  fi
  rm -f "$temp_env" "$temp_nginx" "$metadata_env" "$metadata_nginx" "$metadata_enabled"
  exit "$status"
}
trap on_exit EXIT

TRT_MCP_IMAGE_OVERRIDE="$previous_image" compose "$previous/compose.yaml" config -q
trt_restore_nginx_snapshot "$current_nginx_backup" "$current_nginx_enabled" "$available" "$enabled"
if [[ -f "$rollback_env" ]]; then install -m 0600 "$rollback_env" "$app_env"; fi
trt_atomic_symlink "$previous" "$base/current"
trt_atomic_symlink "$current" "$base/previous"
TRT_MCP_IMAGE_OVERRIDE="$previous_image" compose "$previous/compose.yaml" up -d --no-build --pull never
container_id="$(TRT_MCP_IMAGE_OVERRIDE="$previous_image" compose "$previous/compose.yaml" ps -q trt-workspace-mcp)"
[[ -n "$container_id" ]] || { echo "Previous Compose service did not start." >&2; exit 1; }
bash "$health_checker" "$container_id" "https://$previous_domain" "$app_env"
install -m 0600 "$temp_env" "$state/previous.env.new"
mv -f "$state/previous.env.new" "$state/previous.env"
printf '%s\n' "$previous_nginx_backup" > "$state/previous.nginx.new"
chmod 0600 "$state/previous.nginx.new"
mv -f "$state/previous.nginx.new" "$state/previous.nginx"
printf '%s\n' "$previous_nginx_enabled" > "$state/previous-nginx-enabled.new"
chmod 0600 "$state/previous-nginx-enabled.new"
mv -f "$state/previous-nginx-enabled.new" "$state/previous-nginx-enabled"
rollback_complete=true
echo "Rollback succeeded: release=$(basename "$previous") image=$previous_image"
