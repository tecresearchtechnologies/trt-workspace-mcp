#!/usr/bin/env bash

trt_rollback() {
  local base="$1"
  local service="$2"
  local health_check="$3"
  local previous current

  previous="$(readlink "$base/previous" 2>/dev/null || true)"
  current="$(readlink "$base/current" 2>/dev/null || true)"
  [[ -n "$previous" && "$previous" == "$base"/releases/* && -d "$previous" ]] || { echo "No valid previous release is available." >&2; return 1; }
  [[ -n "$current" && "$current" == "$base"/releases/* && -d "$current" ]] || { echo "Current release pointer is invalid." >&2; return 1; }

  ln -sfn "$previous" "$base/current.rollback"
  mv -Tf "$base/current.rollback" "$base/current"
  if ! systemctl restart "$service" || ! "$health_check"; then
    ln -sfn "$current" "$base/current.restore"
    mv -Tf "$base/current.restore" "$base/current"
    systemctl restart "$service" || true
    "$health_check" || true
    echo "Rollback failed health check; restored the prior current release." >&2
    return 1
  fi
  ln -sfn "$current" "$base/previous.rollback"
  mv -Tf "$base/previous.rollback" "$base/previous"
  echo "Rolled back to $previous"
}
