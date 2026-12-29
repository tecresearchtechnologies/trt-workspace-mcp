#!/usr/bin/env python3
import os
import re
import sys
import tempfile
from pathlib import Path

KEY = re.compile(r"^(?:export )?([A-Za-z_][A-Za-z0-9_]*)=")
MAX_BYTES = 65536


def lines_and_keys(content, label):
    if len(content.encode("utf-8")) > MAX_BYTES or "\0" in content:
        raise ValueError(f"{label} exceeds the supported size or contains invalid data")
    lines = content.splitlines(keepends=True)
    keys = {}
    for index, raw in enumerate(lines):
        line = raw.rstrip("\r\n")
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        match = KEY.match(line)
        if not match:
            raise ValueError(f"{label} contains an unsupported entry at line {index + 1}")
        key = match.group(1)
        if key in keys:
            raise ValueError(f"{label} contains a duplicate key: {key}")
        keys[key] = index
    return lines, keys


def main():
    if len(sys.argv) != 4:
        raise ValueError("Usage: merge-env-file.py EXISTING INCOMING OUTPUT")
    existing_path, incoming_path, output_path = map(Path, sys.argv[1:])
    existing_content = existing_path.read_text(encoding="utf-8") if existing_path.exists() else ""
    incoming_content = incoming_path.read_text(encoding="utf-8")
    existing_lines, existing_keys = lines_and_keys(existing_content, "Existing environment file")
    incoming_lines, incoming_keys = lines_and_keys(incoming_content, "Incoming environment file")

    merged = []
    replaced = set()
    for raw in existing_lines:
        key_match = KEY.match(raw.rstrip("\r\n"))
        if key_match and key_match.group(1) in incoming_keys:
            key = key_match.group(1)
            if key not in replaced:
                merged.append(incoming_lines[incoming_keys[key]].rstrip("\r\n") + "\n")
                replaced.add(key)
        else:
            merged.append(raw if raw.endswith("\n") else raw + "\n")
    for key, index in incoming_keys.items():
        if key not in existing_keys:
            merged.append(incoming_lines[index].rstrip("\r\n") + "\n")

    output_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".env-merge-", dir=output_path.parent)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as stream:
            stream.writelines(merged)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, output_path)
        os.chmod(output_path, 0o600)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


if __name__ == "__main__":
    try:
        main()
    except (OSError, UnicodeError, ValueError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
