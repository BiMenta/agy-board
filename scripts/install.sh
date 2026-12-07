#!/usr/bin/env bash
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="${HOME}/.gemini/config/plugins/agy-board"

if [ "${1:-}" = "--build" ]; then
  echo "Building UI bundles..."
  (cd "$SRC_DIR/ui" && npm install --no-audit --no-fund && npx tsc --noEmit && npm run build)
fi

mkdir -p "$TARGET_DIR"
rsync -a --delete \
  --exclude '.git' \
  --exclude 'ui/node_modules' \
  --exclude '__pycache__' \
  --exclude '*.pyc' \
  --exclude '.pytest_cache' \
  --exclude 'tests' \
  --exclude 'scripts' \
  --exclude 'docs' \
  --exclude '.DS_Store' \
  "$SRC_DIR/" "$TARGET_DIR/"

chmod +x "$TARGET_DIR/bin/agy-board-server"

echo "Installed agy-board plugin to: $TARGET_DIR"
"$TARGET_DIR/bin/agy-board-server" --doctor
