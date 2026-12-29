#!/usr/bin/env bash

trt_restore_nginx_snapshot() {
  local backup="$1"
  local enabled_before="$2"
  local available="$3"
  local enabled="$4"
  local temporary="${available}.rollback.$$"
  local resolved

  if [[ "$backup" == "ABSENT" ]]; then
    if [[ -L "$enabled" ]]; then
      resolved="$(readlink -f "$enabled" 2>/dev/null || true)"
      [[ "$resolved" == "$available" ]] || { echo "Refusing to remove an unrelated Nginx site link." >&2; return 1; }
      rm -- "$enabled"
    elif [[ -e "$enabled" ]]; then
      echo "Refusing to modify a non-symlink Nginx site entry." >&2
      return 1
    fi
    rm -f -- "$available"
  else
    [[ -f "$backup" && ! -L "$backup" ]] || { echo "Nginx configuration backup is missing." >&2; return 1; }
    install -m 0644 "$backup" "$temporary"
    mv -f -- "$temporary" "$available"
    if [[ "$enabled_before" == "true" ]]; then
      if [[ -L "$enabled" ]]; then
        resolved="$(readlink -f "$enabled" 2>/dev/null || true)"
        [[ "$resolved" == "$available" ]] || { echo "Refusing to modify an unrelated Nginx site link." >&2; return 1; }
      elif [[ -e "$enabled" ]]; then
        echo "Refusing to modify a non-symlink Nginx site entry." >&2
        return 1
      else
        ln -s "$available" "$enabled"
      fi
    else
      if [[ -L "$enabled" ]]; then
        resolved="$(readlink -f "$enabled" 2>/dev/null || true)"
        [[ "$resolved" == "$available" ]] || { echo "Refusing to remove an unrelated Nginx site link." >&2; return 1; }
        rm -- "$enabled"
      elif [[ -e "$enabled" ]]; then
        echo "Refusing to modify a non-symlink Nginx site entry." >&2
        return 1
      fi
    fi
  fi
  nginx -t && systemctl reload nginx
}

trt_atomic_symlink() {
  local target="$1"
  local link="$2"
  local temporary="${link}.new.$$"
  ln -s "$target" "$temporary"
  mv -Tf -- "$temporary" "$link"
}
