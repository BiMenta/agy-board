#!/usr/bin/env bash
set -euo pipefail

TARGET_DIR="${HOME}/.gemini/config/plugins/kaneo-board"
DATA_DIR="${HOME}/.gemini/data/kaneo-board"

if [ -d "$TARGET_DIR" ]; then
  rm -rf "$TARGET_DIR"
  echo "Removed plugin directory: $TARGET_DIR"
else
  echo "Plugin directory not found: $TARGET_DIR"
fi

if [ "${1:-}" = "--purge-data" ]; then
  rm -rf "$DATA_DIR"
  echo "Purged local database directory: $DATA_DIR"
else
  echo "Kept local project database at: $DATA_DIR (pass --purge-data to delete it)"
fi
