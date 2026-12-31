#!/usr/bin/env bash
set -euo pipefail
DESKTOP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ROOT_DIR="$(cd "$DESKTOP_DIR/.." && pwd)"
OUT_DIR="$DESKTOP_DIR/build/backend-dist"
WORK_DIR="$DESKTOP_DIR/build/pyinstaller-work"
SPEC_DIR="$DESKTOP_DIR/build/pyinstaller-spec"

rm -rf "$OUT_DIR" "$WORK_DIR" "$SPEC_DIR"
mkdir -p "$OUT_DIR" "$WORK_DIR" "$SPEC_DIR"

cd "$ROOT_DIR/backend"
echo "Building backend with PyInstaller…"
uv run --with "pyinstaller>=6.15,<7" pyinstaller \
  --noconfirm --clean --onedir --name codeatlas-backend \
  --distpath "$OUT_DIR" --workpath "$WORK_DIR" --specpath "$SPEC_DIR" \
  --paths . \
  --collect-submodules uvicorn \
  --collect-submodules sqlalchemy.dialects.sqlite \
  --copy-metadata sqlalchemy \
  --copy-metadata alembic \
  --copy-metadata pydantic \
  --copy-metadata fastapi \
  --add-data "$ROOT_DIR/backend/migrations:migrations" \
  run_server.py
echo "Backend built: $OUT_DIR/codeatlas-backend/codeatlas-backend"
