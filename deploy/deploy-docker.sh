#!/usr/bin/env bash
set -euo pipefail
umask 077

image_ref="${1:?immutable GHCR image digest required}"
release_id="${2:?release identifier required}"
compose_source="${3:?uploaded Compose file required}"
environment_source="${4:?uploaded environment file required}"
app_domain="${5:?application domain required}"
nginx_template="${6:?uploaded Nginx template required}"

[[ "$image_ref" =~ ^ghcr\.io/tecresearchtechnologies/trt-workspace-mcp@sha256:[a-f0-9]{64}$ ]] || { echo "Invalid immutable GHCR image reference." >&2; exit 1; }
[[ "$release_id" =~ ^[a-f0-9]{40}-[0-9]+-[0-9]+$ ]] || { echo "Invalid release identifier." >&2; exit 1; }
[[ "$app_domain" =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$ ]] || { echo "APP_DOMAIN must be a valid DNS hostname." >&2; exit 1; }

expected_prefix="/tmp/trt-workspace-mcp-${release_id}"
[[ "$compose_source" == "${expected_prefix}.compose.yaml" &&
   "$environment_source" == "${expected_prefix}.env" &&
   "$nginx_template" == "${expected_prefix}.nginx.conf" ]] || { echo "Uploaded deployment file paths are invalid." >&2; exit 1; }
for file in "$compose_source" "$environment_source" "$nginx_template"; do
  [[ -f "$file" && ! -L "$file" ]] || { echo "An uploaded deployment file is missing or invalid." >&2; exit 1; }
done
cleanup_uploads() { rm -f -- "$compose_source" "$environment_source" "$nginx_template"; }
trap cleanup_uploads EXIT

base="$(realpath -m -- "${TRT_DOCKER_ROOT:-${HOME:?HOME must be set}/.local/share/trt-workspace-mcp}")"
state="$(realpath -m -- "${TRT_DOCKER_STATE_DIR:-$base/state}")"
app_env="$(realpath -m -- "${TRT_DOCKER_ENV_FILE:-$base/.env}")"
workspace="$(realpath -m -- "${TRT_WORKSPACE_HOST_PATH:-$HOME/trt-workspaces}")"
[[ "$base" != "/" && "$state" != "/" && "$workspace" != "/" ]] || { echo "Deployment and workspace paths must not be filesystem root." >&2; exit 1; }
available="${TRT_NGINX_SITES_AVAILABLE:-/etc/nginx/sites-available/trt-workspace-mcp.conf}"
enabled="${TRT_NGINX_SITES_ENABLED:-/etc/nginx/sites-enabled/trt-workspace-mcp.conf}"
nginx_backups="${TRT_NGINX_BACKUP_DIR:-$state/nginx-backups}"
certificate_root="${TRT_CERTIFICATE_ROOT:-/etc/letsencrypt/live}"
compose_project=trt-workspace-mcp
release_root="$base/releases"
release="$release_root/$release_id"
staging="$release_root/.staging-$release_id"
env_backups="$state/env-backups"
env_candidate="$base/.env.candidate-$release_id"
nginx_temp="${available}.new-$release_id"
backup_path="ABSENT"
nginx_backup="ABSENT"
nginx_enabled_before=false
old_current="$(readlink "$base/current" 2>/dev/null || true)"
old_previous="$(readlink "$base/previous" 2>/dev/null || true)"
deploy_active=false
nginx_changed=false
stage_exists=false
cleanup_uploads() {
  rm -f -- "$compose_source" "$environment_source" "$nginx_template" "$env_candidate" "$nginx_temp"
  [[ "$stage_exists" != true ]] || rm -rf -- "$staging"
}
trap cleanup_uploads EXIT

lib="${TRT_DOCKER_DEPLOY_LIB:-/usr/local/lib/trt-workspace-mcp/docker-deploy-lib.sh}"
env_merger="${TRT_ENV_MERGER:-/usr/local/lib/trt-workspace-mcp/merge-env-file.py}"
env_checker="${TRT_ENV_CHECKER:-/usr/local/sbin/trt-workspace-mcp-env-check}"
health_checker="${TRT_HEALTH_CHECKER:-/usr/local/sbin/trt-workspace-mcp-health}"
[[ -r "$lib" && -r "$env_checker" && -r "$health_checker" && -r "$env_merger" ]] || { echo "Docker deployment helpers are missing; run deploy/bootstrap-ubuntu.sh first." >&2; exit 1; }
source "$lib"

for command_name in docker nginx systemctl getent openssl curl python3; do
  command -v "$command_name" >/dev/null 2>&1 || { echo "Required host command is missing: $command_name" >&2; exit 1; }
done
docker compose version >/dev/null 2>&1 || { echo "Docker Compose v2 is required." >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker daemon is unavailable." >&2; exit 1; }
[[ -d "$(dirname "$available")" && -d "$(dirname "$enabled")" ]] || { echo "Nginx sites-available/sites-enabled directories are unavailable." >&2; exit 1; }
[[ ! -e "$base" || ( -d "$base" && ! -L "$base" ) ]] || { echo "Deployment directory is not a regular directory." >&2; exit 1; }
mkdir -p "$release_root" "$state" "$env_backups" "$nginx_backups" "$workspace"
[[ -w "$base" && -w "$release_root" && -w "$state" ]] || { echo "Deployment directories are not writable." >&2; exit 1; }
[[ ! -e "$release" && ! -e "$staging" ]] || { echo "Release identifier already exists; deploy with a new run identifier." >&2; exit 1; }
if [[ -n "$old_current" ]]; then
  [[ "$old_current" == "$release_root"/* && -d "$old_current" ]] || { echo "Current deployment pointer is invalid." >&2; exit 1; }
fi
if [[ -n "$old_previous" ]]; then
  [[ "$old_previous" == "$release_root"/* && -d "$old_previous" ]] || { echo "Previous deployment pointer is invalid." >&2; exit 1; }
fi

if ! getent ahosts "$app_domain" >/dev/null 2>&1; then
  echo "APP_DOMAIN DNS does not resolve yet; configure DNS manually before deployment." >&2
  exit 1
fi
certificate="$certificate_root/$app_domain/fullchain.pem"
private_key="$certificate_root/$app_domain/privkey.pem"
if [[ ! -s "$certificate" || ! -s "$private_key" ]] ||
  ! openssl x509 -in "$certificate" -noout -checkhost "$app_domain" >/dev/null 2>&1 ||
  ! openssl x509 -in "$certificate" -noout -checkend 3600 >/dev/null 2>&1; then
  echo "A valid existing TLS certificate for APP_DOMAIN is required; provision it manually before deployment." >&2
  exit 1
fi
certificate_key_hash="$(openssl x509 -in "$certificate" -pubkey -noout | openssl pkey -pubin -outform DER 2>/dev/null | sha256sum | awk '{print $1}')"
private_key_hash="$(openssl pkey -in "$private_key" -passin pass: -pubout -outform DER 2>/dev/null | sha256sum | awk '{print $1}')"
[[ -n "$certificate_key_hash" && "$certificate_key_hash" == "$private_key_hash" ]] || { echo "The TLS certificate and private key do not match." >&2; exit 1; }

if [[ -e "$enabled" || -L "$enabled" ]]; then
  [[ -L "$enabled" && "$(readlink -f "$enabled" 2>/dev/null || true)" == "$available" ]] || {
    echo "The dedicated Nginx site entry is occupied by an unrelated file; refusing to overwrite it." >&2
    exit 1
  }
  nginx_enabled_before=true
fi
if [[ -e "$available" || -L "$available" ]]; then
  [[ -f "$available" && ! -L "$available" ]] || { echo "The dedicated Nginx site configuration is not a regular file." >&2; exit 1; }
  nginx_backup="$nginx_backups/$release_id.conf"
  install -m 0600 "$available" "$nginx_backup"
fi

if [[ -e "$app_env" ]]; then
  [[ -f "$app_env" && ! -L "$app_env" ]] || { echo "Application environment path must be a regular file." >&2; exit 1; }
  backup_path="$env_backups/$release_id.env"
  install -m 0600 "$app_env" "$backup_path"
fi

install -d -m 0700 "$staging"
stage_exists=true
install -m 0644 "$compose_source" "$staging/compose.yaml"
install -m 0644 "$nginx_template" "$staging/nginx.template"
printf '%s\n' "$image_ref" > "$staging/image-ref"
printf '%s\n' "$backup_path" > "$staging/env-backup"
printf '%s\n' "$nginx_backup" > "$staging/nginx-backup"
printf '%s\n' "$nginx_enabled_before" > "$staging/nginx-enabled-before"
printf '%s\n' "$app_domain" > "$staging/domain"

python3 "$env_merger" "$app_env" "$environment_source" "$env_candidate"
bash "$env_checker" "$env_candidate"

compose() {
  local compose_image="${TRT_MCP_IMAGE_OVERRIDE:-$image_ref}"
  TRT_MCP_IMAGE="$compose_image" TRT_MCP_ENV_FILE="$app_env" TRT_WORKSPACE_HOST_PATH="$workspace" \
    docker compose --project-name "$compose_project" --file "$1" "${@:2}"
}

rollback_failed_deployment() {
  local old_image old_compose old_container old_domain
  if [[ "$nginx_changed" == true ]]; then
    trt_restore_nginx_snapshot "$nginx_backup" "$nginx_enabled_before" "$available" "$enabled" || echo "Nginx configuration rollback failed." >&2
  fi
  if [[ -n "$old_current" ]]; then
    trt_atomic_symlink "$old_current" "$base/current"
    if [[ -n "$old_previous" ]]; then trt_atomic_symlink "$old_previous" "$base/previous"; else rm -f "$base/previous"; fi
    if [[ "$backup_path" != "ABSENT" && -f "$backup_path" ]]; then
      install -m 0600 "$backup_path" "$app_env"
    fi
    old_image="$(cat "$old_current/image-ref")"
    old_compose="$old_current/compose.yaml"
    old_domain="$(cat "$old_current/domain")"
    TRT_MCP_IMAGE_OVERRIDE="$old_image" compose "$old_compose" up -d --no-build --pull never || echo "Previous Compose service failed to restart." >&2
    old_container="$(TRT_MCP_IMAGE_OVERRIDE="$old_image" compose "$old_compose" ps -q trt-workspace-mcp 2>/dev/null || true)"
    if [[ -n "$old_container" ]] && ! bash "$health_checker" "$old_container" "https://$old_domain" "$app_env"; then
      echo "Previous deployment rollback did not pass health verification." >&2
    fi
    [[ -n "$old_image" ]] || echo "Previous deployment image reference is missing." >&2
  else
    compose "$release/compose.yaml" stop trt-workspace-mcp || echo "Unable to stop the failed first deployment." >&2
    rm -f "$base/current"
  fi
}

on_exit() {
  local status=$?
  if [[ "$deploy_active" == true && "$status" -ne 0 ]]; then
    echo "Deployment failed; attempting automatic rollback." >&2
    set +e
    rollback_failed_deployment
  fi
  [[ "$stage_exists" != true ]] || rm -rf -- "$staging"
  rm -f -- "$env_candidate" "$nginx_temp"
  rm -f -- "$compose_source" "$environment_source" "$nginx_template"
  exit "$status"
}
trap on_exit EXIT

TRT_MCP_ENV_FILE="$env_candidate" TRT_MCP_IMAGE="$image_ref" TRT_WORKSPACE_HOST_PATH="$workspace" \
  docker compose --project-name "$compose_project" --file "$staging/compose.yaml" config -q
TRT_MCP_ENV_FILE="$env_candidate" TRT_MCP_IMAGE="$image_ref" TRT_WORKSPACE_HOST_PATH="$workspace" \
  docker compose --project-name "$compose_project" --file "$staging/compose.yaml" pull

mv "$staging" "$release"
stage_exists=false
deploy_active=true
if [[ -n "$old_current" ]]; then trt_atomic_symlink "$old_current" "$base/previous"; fi
trt_atomic_symlink "$release" "$base/current"
mv "$env_candidate" "$app_env"
chmod 0600 "$app_env"
compose "$release/compose.yaml" up -d --no-build
container_id="$(compose "$release/compose.yaml" ps -q trt-workspace-mcp)"
[[ -n "$container_id" ]] || { echo "Compose did not start the TRT Workspace MCP container." >&2; exit 1; }
bash "$health_checker" "$container_id" "http://127.0.0.1:8787" "$app_env"

sed "s/__APP_DOMAIN__/$app_domain/g" "$release/nginx.template" > "$nginx_temp"
chmod 0644 "$nginx_temp"
nginx_changed=true
mv "$nginx_temp" "$available"
if [[ "$nginx_enabled_before" != true ]]; then ln -s "$available" "$enabled"; fi
if ! nginx -t; then
  echo "Nginx validation failed; deployment will be rolled back." >&2
  exit 1
fi
if ! systemctl reload nginx; then
  echo "Nginx reload failed; deployment will be rolled back." >&2
  exit 1
fi

bash "$health_checker" "$container_id" "https://$app_domain" "$app_env"
if [[ "$backup_path" != "ABSENT" && -f "$backup_path" ]]; then
  install -m 0600 "$backup_path" "$state/previous.env.new"
  mv -f "$state/previous.env.new" "$state/previous.env"
else
  rm -f "$state/previous.env" "$state/previous.env.new"
fi
if [[ "$nginx_backup" == "ABSENT" ]]; then
  printf 'ABSENT\n' > "$state/previous.nginx.new"
  chmod 0600 "$state/previous.nginx.new"
else
  printf '%s\n' "$nginx_backup" > "$state/previous.nginx.new"
  chmod 0600 "$state/previous.nginx.new"
fi
mv -f "$state/previous.nginx.new" "$state/previous.nginx"
printf '%s\n' "$nginx_enabled_before" > "$state/previous-nginx-enabled.new"
chmod 0600 "$state/previous-nginx-enabled.new"
mv -f "$state/previous-nginx-enabled.new" "$state/previous-nginx-enabled"
deploy_active=false
echo "Deployment succeeded: release=$release_id image=$image_ref"
